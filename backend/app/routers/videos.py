"""Video gửi lên máy chủ: chấm lại bằng mô hình nặng hơn, gán nhãn để hiệu chỉnh tiêu chí."""
from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import EXERCISES, Attempt, Enrollment, Klass, RepLabel, User, VideoJob
from ..security import audit, current_user, make_token, read_token
from ..worker import keypoints_path, video_path
from .classes import get_class_for

router = APIRouter(prefix="/api/videos", tags=["videos"])
EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".3gp"}
CHUNK = 1 << 20


class LabelIn(BaseModel):
    rep_index: int = Field(ge=0)
    counted_ok: bool = True
    faults: dict[str, bool] = Field(default_factory=dict)


class LabelsIn(BaseModel):
    labels: list[LabelIn] = Field(max_length=500)


def job_out(j: VideoJob, db: Session, full: bool = False) -> dict:
    student = db.get(User, j.student_id) if j.student_id else None
    out = {"id": j.id, "exercise": j.exercise, "attempt_id": j.attempt_id, "class_id": j.class_id,
           "student_id": j.student_id, "student_name": student.full_name if student else "", "purpose": j.purpose,
           "note": j.note, "filename": j.filename, "size": j.size, "status": j.status, "error": j.error,
           "model": j.model, "criteria_version": j.criteria_version, "video_deleted": j.video_deleted,
           "created_at": j.created_at, "finished_at": j.finished_at,
           "summary": {k: j.result.get(k) for k in ("reps", "score", "compare", "warning")} if j.result else None}
    if full:
        out["result"] = j.result
        out["labels"] = [{"rep_index": lb.rep_index, "counted_ok": lb.counted_ok, "faults": lb.faults}
                         for lb in db.scalars(select(RepLabel).where(RepLabel.job_id == j.id))]
        if not j.video_deleted:
            # <video> không gửi được mã đăng nhập, nên dùng đường dẫn có mã riêng, hết hạn sau 2 giờ
            t = make_token({"kind": "video", "job": j.id}, 7200)
            out["video_url"] = f"/api/videos/{j.id}/file?t={t}"
    return out


def can_see(db: Session, j: VideoJob, user: User) -> bool:
    if user.role in ("admin", "expert"):
        return True
    if user.role == "teacher":
        if j.uploaded_by == user.id:
            return True
        k = db.get(Klass, j.class_id) if j.class_id else None
        return bool(k and k.teacher_id == user.id)
    return user.role == "student" and j.student_id == user.id


def get_job(db: Session, job_id: int, user: User) -> VideoJob:
    j = db.get(VideoJob, job_id)
    if not j or not can_see(db, j, user):
        raise HTTPException(404, "Không tìm thấy video")
    return j


@router.post("")
async def upload(file: UploadFile = File(...), exercise: str = Form(...), purpose: str = Form("recheck"),
                 attempt_id: int | None = Form(None), class_id: int | None = Form(None),
                 student_id: int | None = Form(None), note: str = Form(""),
                 db: Session = Depends(get_db), user: User = Depends(current_user)):
    if exercise not in EXERCISES:
        raise HTTPException(400, "Bài không hợp lệ")
    if purpose not in ("recheck", "label"):
        raise HTTPException(400, "Mục đích không hợp lệ")
    name = (file.filename or "video.mp4").replace("/", "_").replace("\\", "_")[-120:]
    ext = name[name.rfind("."):].lower() if "." in name else ""
    if ext not in EXTS:
        raise HTTPException(400, "Chỉ nhận tệp video (mp4, mov, webm, mkv, avi)")

    if attempt_id:
        att = db.get(Attempt, attempt_id)
        if not att:
            raise HTTPException(404, "Không tìm thấy lượt tập")
        if user.role == "student":
            if att.student_id != user.id:
                raise HTTPException(403, "Chỉ gửi video cho lượt tập của chính bạn")
        elif user.role == "teacher":
            if not att.class_id:
                raise HTTPException(403, "Lượt tập không thuộc lớp của bạn")
            get_class_for(db, att.class_id, user)
        if att.exercise != exercise:
            raise HTTPException(400, "Bài của video khác bài của lượt tập")
        class_id, student_id = att.class_id, att.student_id
    elif user.role == "student":
        raise HTTPException(400, "Sinh viên chỉ gửi video để khiếu nại một lượt tập cụ thể")
    else:
        if user.role == "teacher" and not class_id and purpose == "recheck":
            raise HTTPException(400, "Chọn lớp cho video")
        if class_id:
            get_class_for(db, class_id, user)
            if student_id and not db.scalar(select(Enrollment).where(Enrollment.class_id == class_id,
                                                                     Enrollment.student_id == student_id)):
                raise HTTPException(400, "Sinh viên không thuộc lớp")
        elif student_id:
            raise HTTPException(400, "Chọn lớp của sinh viên")
    if purpose == "label" and user.role not in ("expert", "admin", "teacher"):
        raise HTTPException(403, "Không có quyền")

    job = VideoJob(exercise=exercise, attempt_id=attempt_id, class_id=class_id, student_id=student_id,
                   uploaded_by=user.id, purpose=purpose, note=note[:500], filename=name, status="uploading")
    db.add(job)
    db.flush()
    settings.video_dir.mkdir(parents=True, exist_ok=True)
    dest = video_path(job)
    limit, size = settings.video_max_mb * CHUNK, 0
    try:
        with dest.open("wb") as out:
            while chunk := await file.read(CHUNK):
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"Video lớn hơn {settings.video_max_mb} MB; hãy cắt ngắn hoặc giảm độ phân giải")
                out.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        db.rollback()
        raise
    job.size, job.status = size, "queued"
    audit(db, user, "video_upload", f"{job.id} {exercise} {purpose}")
    db.commit()
    return job_out(job, db)


@router.get("")
def list_jobs(status: str | None = None, purpose: str | None = None, exercise: str | None = None,
              db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(VideoJob).order_by(VideoJob.id.desc()).limit(300)
    if user.role == "teacher":
        mine = select(Klass.id).where(Klass.teacher_id == user.id)
        q = q.where(or_(VideoJob.uploaded_by == user.id, VideoJob.class_id.in_(mine)))
    elif user.role == "student":
        q = q.where(VideoJob.student_id == user.id)
    for col, v in ((VideoJob.status, status), (VideoJob.purpose, purpose), (VideoJob.exercise, exercise)):
        if v:
            q = q.where(col == v)
    return [job_out(j, db) for j in db.scalars(q)]


@router.get("/{job_id}")
def detail(job_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    return job_out(get_job(db, job_id, user), db, full=True)


@router.get("/{job_id}/file")
def file(job_id: int, t: str, db: Session = Depends(get_db)):
    d = read_token(t, "video")
    if d.get("job") != job_id:
        raise HTTPException(403, "Sai mã")
    j = db.get(VideoJob, job_id)
    if not j or j.video_deleted or not video_path(j).exists():
        raise HTTPException(404, "Video đã bị xoá")
    return FileResponse(video_path(j), filename=j.filename)


@router.post("/{job_id}/retry")
def retry(job_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    j = get_job(db, job_id, user)
    if user.role == "student":
        raise HTTPException(403, "Không có quyền")
    if j.status not in ("failed", "done") or j.video_deleted:
        raise HTTPException(400, "Chỉ xử lý lại video đã xong hoặc bị lỗi và còn tệp")
    j.status, j.error = "queued", ""
    db.commit()
    return job_out(j, db)


@router.delete("/{job_id}")
def delete(job_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    j = get_job(db, job_id, user)
    if user.role != "admin" and j.uploaded_by != user.id:
        raise HTTPException(403, "Chỉ người gửi hoặc quản trị được xoá")
    video_path(j).unlink(missing_ok=True)
    keypoints_path(j).unlink(missing_ok=True)
    audit(db, user, "video_delete", str(j.id))
    db.delete(j)
    db.commit()
    return {"ok": True}


@router.put("/{job_id}/labels")
def save_labels(job_id: int, body: LabelsIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Chuyên gia (hoặc giảng viên được giao) đánh dấu lần nào có lỗi thật để hiệu chỉnh ngưỡng."""
    if user.role not in ("expert", "admin", "teacher"):
        raise HTTPException(403, "Không có quyền")
    j = get_job(db, job_id, user)
    if j.status != "done":
        raise HTTPException(400, "Video chưa xử lý xong")
    reps = j.result.get("rep_log", [])
    for lb in body.labels:
        if lb.rep_index >= len(reps) or "m" not in reps[lb.rep_index]:
            raise HTTPException(400, f"Không có lần thứ {lb.rep_index + 1}")
        row = db.scalar(select(RepLabel).where(RepLabel.job_id == j.id, RepLabel.rep_index == lb.rep_index))
        if not row:
            row = RepLabel(job_id=j.id, rep_index=lb.rep_index, exercise=j.exercise, labeled_by=user.id)
            db.add(row)
        row.counted_ok, row.faults, row.measures = lb.counted_ok, lb.faults, reps[lb.rep_index]["m"]
        row.labeled_by = user.id
    audit(db, user, "video_labels", f"{j.id}: {len(body.labels)}")
    db.commit()
    return job_out(j, db, full=True)
