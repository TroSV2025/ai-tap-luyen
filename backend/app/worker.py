"""Tiến trình xử lý video chạy riêng với máy chủ web: python -m app.worker

Lấy lần lượt video trong hàng đợi, chạy mô hình tư thế, chấm bằng cùng bộ tiêu chí, so với kết
quả trên điện thoại (nếu video gắn với một lượt tập), rồi lưu kết quả. Khung xương được lưu lại
(không phải video) để sau này huấn luyện mô hình; video tự xoá sau VIDEO_KEEP_DAYS ngày.
"""
from __future__ import annotations

import gzip
import json
import logging
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import Base, SessionLocal, engine
from .engine import analyse
from .models import Attempt, Criteria, VideoJob
from .pose import get_backend
from .scoring import FLAG_TEXT, score_attempt

log = logging.getLogger("worker")

# Lệch quá ngưỡng này giữa điện thoại và máy chủ thì gắn cờ cho giảng viên xem lại
REP_DIFF = 2
SCORE_DIFF = 10.0


def video_path(job: VideoJob):
    return settings.video_dir / f"{job.id}{job.filename[job.filename.rfind('.'):]}"


def keypoints_path(job: VideoJob):
    return settings.video_dir / f"{job.id}.keypoints.json.gz"


def claim(db: Session) -> VideoJob | None:
    q = select(VideoJob).where(VideoJob.status == "queued").order_by(VideoJob.id).limit(1)
    if engine.dialect.name == "postgresql":
        q = q.with_for_update(skip_locked=True)
    job = db.scalar(q)
    if job:
        job.status, job.started_at = "processing", datetime.now(timezone.utc)
        db.commit()
    return job


def process(db: Session, job: VideoJob) -> None:
    backend = get_backend()
    att = db.get(Attempt, job.attempt_id) if job.attempt_id else None
    # So sánh công bằng: dùng đúng phiên bản tiêu chí của lượt tập; nếu không có thì bản đang phát hành
    q = select(Criteria).where(Criteria.exercise == job.exercise)
    q = q.where(Criteria.version == att.criteria_version) if att else q.where(Criteria.status == "published")
    crit = db.scalar(q)
    if not crit:
        raise ValueError("Không có tiêu chí cho bài này")

    frames = list(backend.frames(video_path(job)))
    if not frames:
        raise ValueError("Video không có khung hình nào")
    seen = sum(1 for _, P, _ in frames if P is not None)
    an = analyse(crit.config, frames)
    goal_type = att.goal_type if att else ("time" if crit.config.get("type") == "hold" else "reps")
    goal_value = att.goal_value if att else max(1, round(an.duration_sec) if goal_type == "time" else len(an.rep_log))
    r = score_attempt(crit.config, goal_type, goal_value, an.duration_sec, an.active_sec, an.rep_log, an.events)

    result = {
        "frames": len(frames), "frames_with_person": seen, "duration_sec": an.duration_sec,
        "active_sec": an.active_sec, "reps": r.reps, "quality": r.quality, "completion": r.completion,
        "score": r.score, "faults": r.faults, "flags": r.flags, "rep_log": an.rep_log, "events": an.events,
        "goal_type": goal_type, "goal_value": goal_value,
    }
    if seen < len(frames) * 0.3:
        result["warning"] = "Ít khung hình thấy rõ người tập; kết quả có thể không đáng tin"

    if att:
        cmp = {"phone_reps": att.reps, "server_reps": r.reps, "phone_score": att.score, "server_score": r.score,
               "phone_active_sec": att.active_sec, "server_active_sec": r.active_sec}
        hold = crit.config.get("type") == "hold"
        mismatch = (abs(att.active_sec - r.active_sec) > max(3, 0.15 * goal_value)) if hold else abs(att.reps - r.reps) >= REP_DIFF
        mismatch = mismatch or abs(att.score - r.score) >= SCORE_DIFF
        cmp["mismatch"] = mismatch
        result["compare"] = cmp
        if mismatch:
            flags = [f for f in att.flags if f["code"] != "server_mismatch"]
            detail = (f"điện thoại {att.reps} lần/{att.score} điểm, máy chủ {r.reps} lần/{r.score} điểm"
                      if not hold else f"điện thoại giữ {att.active_sec:.0f}s, máy chủ {r.active_sec:.0f}s")
            flags.append({"code": "server_mismatch", "text": FLAG_TEXT["server_mismatch"], "detail": detail})
            att.flags = flags
            if att.status == "submitted":
                att.status = "flagged"

    # Lưu khung xương (không phải ảnh) để gán nhãn và huấn luyện sau này
    with gzip.open(keypoints_path(job), "wt", encoding="utf-8") as f:
        json.dump({"model": backend.name, "exercise": job.exercise,
                   "frames": [[t, [[round(x, 1), round(y, 1), round(v, 3)] for x, y, v in P] if P else None, n]
                              for t, P, n in frames]}, f)

    job.result, job.model, job.criteria_version = result, backend.name, crit.version
    job.status, job.finished_at, job.error = "done", datetime.now(timezone.utc), ""


def run_one(db: Session) -> bool:
    job = claim(db)
    if not job:
        return False
    log.info("Xử lý video %s (%s)", job.id, job.exercise)
    try:
        process(db, job)
    except Exception as e:  # lỗi của một video không làm dừng tiến trình
        db.rollback()
        log.exception("Video %s lỗi", job.id)
        job = db.get(VideoJob, job.id)
        job.status, job.error, job.finished_at = "failed", str(e)[:500], datetime.now(timezone.utc)
    db.commit()
    return True


def purge_old_videos(db: Session) -> int:
    """Xoá tệp video quá hạn lưu; giữ kết quả và khung xương."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=settings.video_keep_days)
    n = 0
    for job in db.scalars(select(VideoJob).where(VideoJob.video_deleted.is_(False), VideoJob.created_at < cutoff,
                                                 VideoJob.status.in_(("done", "failed")))):
        video_path(job).unlink(missing_ok=True)
        job.video_deleted = True
        n += 1
    db.commit()
    return n


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    Base.metadata.create_all(engine)
    settings.video_dir.mkdir(parents=True, exist_ok=True)
    # Video đang xử lý dở khi tiến trình dừng đột ngột: đưa lại vào hàng đợi.
    # Vì vậy chỉ chạy MỘT tiến trình xử lý (một máy GPU/CPU là đủ cho một trường).
    with SessionLocal() as db:
        for job in db.scalars(select(VideoJob).where(VideoJob.status == "processing")):
            job.status = "queued"
        db.commit()
    last_purge = 0.0
    log.info("Sẵn sàng xử lý video (mô hình %s)", settings.pose_model)
    while True:
        with SessionLocal() as db:
            if time.time() - last_purge > 3600:
                if n := purge_old_videos(db):
                    log.info("Đã xoá %s video quá hạn", n)
                last_purge = time.time()
            busy = run_one(db)
        if not busy:
            time.sleep(3)


if __name__ == "__main__":
    main()
