import csv
import io
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import EXERCISES, Assignment, Attempt, Criteria, Enrollment, FaceProfile, Klass, User
from ..scoring import FLAG_TEXT, needs_review, score_attempt
from ..security import audit, current_user, read_token, require
from .classes import get_class_for

router = APIRouter(prefix="/api", tags=["attempts"])
MAX_LOG = 2000


class AttemptIn(BaseModel):
    assignment_id: int | None = None
    exercise: str
    criteria_version: int
    goal_type: str = "reps"
    goal_value: int = Field(default=10, gt=0, le=3600)
    duration_sec: float = Field(ge=0, le=7200)
    active_sec: float = Field(default=0, ge=0, le=7200)
    rep_log: list[dict] = Field(default_factory=list, max_length=MAX_LOG)
    events: list[dict] = Field(default_factory=list, max_length=MAX_LOG)
    face_tokens: list[str] = Field(default_factory=list, max_length=500)
    source: str = "live"
    client_id: str | None = Field(default=None, max_length=64)
    finished_at: datetime | None = None


class SemiEntry(BaseModel):
    student_id: int
    duration_sec: float = Field(ge=0, le=7200)
    active_sec: float = Field(default=0, ge=0, le=7200)
    rep_log: list[dict] = Field(default_factory=list, max_length=MAX_LOG)
    events: list[dict] = Field(default_factory=list, max_length=MAX_LOG)


class SemiIn(BaseModel):
    class_id: int
    assignment_id: int | None = None
    exercise: str
    criteria_version: int
    goal_type: str = "reps"
    goal_value: int = Field(gt=0, le=3600)
    entries: list[SemiEntry] = Field(min_length=1, max_length=60)
    client_id: str | None = Field(default=None, max_length=64)
    finished_at: datetime | None = None


class ReviewIn(BaseModel):
    status: str  # confirmed | rejected
    note: str = ""


def att_out(a: Attempt, full: bool = False) -> dict:
    out = {"id": a.id, "assignment_id": a.assignment_id, "class_id": a.class_id, "student_id": a.student_id,
           "student_name": a.student.full_name if a.student else "", "exercise": a.exercise,
           "criteria_version": a.criteria_version, "id_mode": a.id_mode, "goal_type": a.goal_type,
           "goal_value": a.goal_value, "duration_sec": a.duration_sec, "active_sec": a.active_sec, "reps": a.reps,
           "quality": a.quality, "completion": a.completion, "score": a.score, "faults": a.faults, "flags": a.flags,
           "face_checks": a.face_checks, "status": a.status, "review_note": a.review_note, "created_at": a.created_at,
           "finished_at": a.finished_at}
    if full:
        out["rep_log"], out["events"] = a.rep_log, a.events
    return out


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def finish_time(finished_at: datetime | None, flags: list) -> datetime:
    """Thời điểm tập xong. Thiết bị tập không có mạng gửi kèm; máy chủ không nhận thời điểm ở tương lai."""
    now_ = datetime.now(timezone.utc)
    if not finished_at:
        return now_
    f = min(_aware(finished_at), now_)
    delay = now_ - f
    if delay > timedelta(hours=settings.offline_max_hours):
        flags.append({"code": "offline_late", "text": FLAG_TEXT["offline_late"],
                      "detail": f"đồng bộ sau {delay.total_seconds() / 3600:.0f} giờ"})
    elif delay > timedelta(minutes=10):
        flags.append({"code": "offline_sync", "text": FLAG_TEXT["offline_sync"],
                      "detail": f"đồng bộ sau {delay.total_seconds() / 60:.0f} phút"})
    return f


def load_criteria(db: Session, exercise: str, version: int) -> Criteria:
    if exercise not in EXERCISES:
        raise HTTPException(400, "Bài không hợp lệ")
    c = db.scalar(select(Criteria).where(Criteria.exercise == exercise, Criteria.version == version,
                                         Criteria.status.in_(("published", "retired"))))
    if not c:
        raise HTTPException(400, "Phiên bản tiêu chí không hợp lệ, hãy tải lại trang")
    return c


def check_faces(tokens: list[str], user: User, duration: float, flags: list) -> int:
    checks = []
    for t in tokens:
        try:
            d = read_token(t, "face")
        except HTTPException:
            continue
        if d.get("sub") == str(user.id):
            checks.append(d)
    if not any(c.get("ok") for c in checks):
        flags.append({"code": "no_face", "text": FLAG_TEXT["no_face"], "detail": "không có lần so khớp đạt"})
        return len(checks)
    if not any(c.get("live") for c in checks):
        flags.append({"code": "no_face", "text": FLAG_TEXT["no_face"], "detail": "chưa qua kiểm tra người thật"})
    bad = [c for c in checks if not c.get("ok")]
    if bad:
        flags.append({"code": "face_mismatch", "text": FLAG_TEXT["face_mismatch"],
                      "detail": f"{len(bad)}/{len(checks)} lần không khớp"})
    times = sorted(c["at"] for c in checks if c.get("ok"))
    gaps = [b - a for a, b in zip(times, times[1:])]
    if duration > settings.face_recheck_gap * 1.5 and (len(times) < 2 or max(gaps, default=0) > settings.face_recheck_gap * 1.5):
        flags.append({"code": "face_gap", "text": FLAG_TEXT["face_gap"],
                      "detail": f"{len(times)} lần đạt trong {duration:.0f}s"})
    return len(checks)


@router.post("/attempts")
def submit(body: AttemptIn, db: Session = Depends(get_db), user: User = Depends(require("student"))):
    if body.client_id:
        old = db.scalar(select(Attempt).where(Attempt.client_id == f"{user.id}:{body.client_id}"))
        if old:
            return att_out(old)
    crit = load_criteria(db, body.exercise, body.criteria_version)
    pre_flags: list = []
    done_at = finish_time(body.finished_at, pre_flags)
    a_obj, kind, class_id = None, "practice", None
    goal_type, goal_value = body.goal_type, body.goal_value
    if body.assignment_id:
        a_obj = db.get(Assignment, body.assignment_id)
        if not a_obj or a_obj.exercise != body.exercise:
            raise HTTPException(400, "Bài được giao không khớp")
        get_class_for(db, a_obj.class_id, user)
        if a_obj.due_at and done_at > _aware(a_obj.due_at):
            raise HTTPException(400, "Bài đã quá hạn nộp")
        if a_obj.max_attempts:
            n = db.scalar(select(func.count(Attempt.id)).where(Attempt.assignment_id == a_obj.id,
                                                               Attempt.student_id == user.id))
            if n >= a_obj.max_attempts:
                raise HTTPException(400, f"Bạn đã dùng hết {a_obj.max_attempts} lượt cho bài này")
        kind, class_id = a_obj.kind, a_obj.class_id
        goal_type, goal_value = a_obj.goal_type, a_obj.goal_value
    if goal_type not in ("reps", "time"):
        raise HTTPException(400, "Kiểu mục tiêu không hợp lệ")
    r = score_attempt(crit.config, goal_type, goal_value, body.duration_sec, body.active_sec, body.rep_log, body.events)
    r.flags.extend(pre_flags)
    face_checks = 0
    if kind == "test":
        if body.source != "live":
            raise HTTPException(400, "Bài kiểm tra chỉ làm bằng camera trực tiếp")
        face_checks = check_faces(body.face_tokens, user, body.duration_sec, r.flags)
        fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == user.id))
        if fp and fp.approved_at is None:
            r.flags.append({"code": "no_face", "text": FLAG_TEXT["no_face"], "detail": "hồ sơ khuôn mặt chưa được giảng viên duyệt"})
    att = Attempt(assignment_id=a_obj.id if a_obj else None, class_id=class_id, student_id=user.id,
                  submitted_by=user.id, exercise=body.exercise, criteria_version=crit.version, id_mode="auto",
                  source=body.source, goal_type=goal_type, goal_value=goal_value, duration_sec=body.duration_sec,
                  active_sec=r.active_sec, reps=r.reps, quality=r.quality, completion=r.completion, score=r.score,
                  faults=r.faults, rep_log=body.rep_log, events=body.events, flags=r.flags, face_checks=face_checks,
                  status="flagged" if needs_review(r.flags) else "submitted",
                  client_id=f"{user.id}:{body.client_id}" if body.client_id else None, finished_at=done_at)
    db.add(att)
    audit(db, user, "attempt_submit", f"{body.exercise} {r.score}")
    db.commit()
    db.refresh(att)
    return att_out(att)


@router.post("/attempts/semi")
def submit_semi(body: SemiIn, db: Session = Depends(get_db), user: User = Depends(require("teacher", "admin"))):
    """Buổi tập trên lớp, chế độ bán tự động: giảng viên gán tên, kết quả chờ xác nhận."""
    k = get_class_for(db, body.class_id, user)
    prefix = f"{user.id}:{body.client_id}:" if body.client_id else None
    if prefix:
        old = list(db.scalars(select(Attempt).where(Attempt.client_id.startswith(prefix))))
        if old:
            return [att_out(a) for a in old]
    crit = load_criteria(db, body.exercise, body.criteria_version)
    pre_flags: list = []
    done_at = finish_time(body.finished_at, pre_flags)
    roster = set(db.scalars(select(Enrollment.student_id).where(Enrollment.class_id == k.id)))
    out = []
    for e in body.entries:
        if e.student_id not in roster:
            raise HTTPException(400, f"Sinh viên {e.student_id} không thuộc lớp")
        r = score_attempt(crit.config, body.goal_type, body.goal_value, e.duration_sec, e.active_sec, e.rep_log, e.events)
        r.flags.extend(pre_flags)
        att = Attempt(assignment_id=body.assignment_id, class_id=k.id, student_id=e.student_id, submitted_by=user.id,
                      exercise=body.exercise, criteria_version=crit.version, id_mode="semi", source="live",
                      goal_type=body.goal_type, goal_value=body.goal_value, duration_sec=e.duration_sec,
                      active_sec=r.active_sec, reps=r.reps, quality=r.quality, completion=r.completion, score=r.score,
                      faults=r.faults, rep_log=e.rep_log, events=e.events, flags=r.flags, status="pending",
                      client_id=f"{prefix}{e.student_id}" if prefix else None, finished_at=done_at)
        db.add(att)
        out.append(att)
    audit(db, user, "attempt_semi", f"{k.code}: {len(out)}")
    db.commit()
    return [att_out(a) for a in out]


@router.get("/attempts/mine")
def mine(db: Session = Depends(get_db), user: User = Depends(require("student"))):
    return [att_out(a) for a in db.scalars(select(Attempt).where(Attempt.student_id == user.id)
                                           .order_by(Attempt.created_at.desc()).limit(200))]


def _class_attempts(db: Session, class_id: int, assignment_id: int | None, status: str | None):
    q = select(Attempt).where(Attempt.class_id == class_id).order_by(Attempt.created_at.desc())
    if assignment_id:
        q = q.where(Attempt.assignment_id == assignment_id)
    if status:
        q = q.where(Attempt.status == status)
    return list(db.scalars(q.limit(1000)))


@router.get("/classes/{class_id}/attempts")
def class_attempts(class_id: int, assignment_id: int | None = None, status: str | None = None,
                   db: Session = Depends(get_db), user: User = Depends(require("teacher", "admin"))):
    k = get_class_for(db, class_id, user)
    return [att_out(a) for a in _class_attempts(db, k.id, assignment_id, status)]


@router.get("/classes/{class_id}/results.csv")
def class_csv(class_id: int, assignment_id: int | None = None, db: Session = Depends(get_db),
              user: User = Depends(require("teacher", "admin"))):
    k = get_class_for(db, class_id, user)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Mã SV", "Họ tên", "Bài", "Mục tiêu", "Số lần", "Giữ đúng (giây)", "Chất lượng", "Hoàn thành",
                "Điểm", "Trạng thái", "Định danh", "Cờ", "Phiên bản tiêu chí", "Thời điểm"])
    for a in _class_attempts(db, k.id, assignment_id, None):
        w.writerow([a.student.username, a.student.full_name, a.exercise,
                    f"{a.goal_value} {'lần' if a.goal_type == 'reps' else 'giây'}", a.reps, round(a.active_sec),
                    a.quality, f"{a.completion:.0%}", a.score, a.status, a.id_mode,
                    "; ".join(f["text"] for f in a.flags), a.criteria_version, a.created_at.isoformat()])
    audit(db, user, "results_export", k.code)
    db.commit()
    return Response("﻿" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="ket-qua-{k.code}.csv"'})


@router.get("/attempts/{attempt_id}")
def detail(attempt_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    a = db.get(Attempt, attempt_id)
    if not a:
        raise HTTPException(404, "Không tìm thấy lượt tập")
    if user.role == "student":
        if a.student_id != user.id:
            raise HTTPException(403, "Không có quyền")
    elif user.role == "teacher":
        if not a.class_id or db.get(Klass, a.class_id).teacher_id != user.id:
            raise HTTPException(403, "Lượt tập không thuộc lớp của bạn")
    elif user.role != "admin":
        raise HTTPException(403, "Không có quyền")
    return att_out(a, full=True)


@router.post("/attempts/{attempt_id}/review")
def review(attempt_id: int, body: ReviewIn, db: Session = Depends(get_db),
           user: User = Depends(require("teacher", "admin"))):
    a = db.get(Attempt, attempt_id)
    if not a or not a.class_id:
        raise HTTPException(404, "Không tìm thấy lượt tập")
    get_class_for(db, a.class_id, user)
    if body.status not in ("confirmed", "rejected"):
        raise HTTPException(400, "Trạng thái không hợp lệ")
    a.status, a.review_note = body.status, body.note[:500]
    a.reviewed_by, a.reviewed_at = user.id, datetime.now(timezone.utc)
    audit(db, user, "attempt_review", f"{a.id}: {body.status}")
    db.commit()
    return att_out(a)
