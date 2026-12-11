from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import faces
from ..db import get_db
from ..models import Enrollment, FaceProfile, Klass, User
from ..security import audit, make_token, require

router = APIRouter(prefix="/api/faces", tags=["faces"])


class ConsentIn(BaseModel):
    consent: bool
    guardian: bool = False


class EnrollIn(BaseModel):
    vectors: list[list[float]] = Field(min_length=3, max_length=10)


class VerifyIn(BaseModel):
    vector: list[float]
    liveness: bool = False  # thiết bị đã qua thử thách chớp mắt / quay đầu
    challenge: str = ""


@router.post("/consent")
def consent(body: ConsentIn, db: Session = Depends(get_db), user: User = Depends(require("student"))):
    user.consent_face = body.consent
    user.guardian_consent = body.guardian
    user.consent_face_at = datetime.now(timezone.utc)
    if not body.consent:  # rút lại đồng ý thì xoá luôn hồ sơ khuôn mặt
        fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == user.id))
        if fp:
            db.delete(fp)
    audit(db, user, "face_consent", "đồng ý" if body.consent else "rút lại")
    db.commit()
    return {"consent_face": user.consent_face}


@router.post("/enroll")
def enroll(body: EnrollIn, db: Session = Depends(get_db), user: User = Depends(require("student"))):
    if not user.consent_face:
        raise HTTPException(403, "Cần đồng ý cho phép dùng khuôn mặt trước khi đăng ký")
    if not all(faces.valid_vector(v) for v in body.vectors):
        raise HTTPException(400, "Dữ liệu khuôn mặt không hợp lệ")
    # Các mẫu phải cùng một người: mỗi mẫu gần vector trung bình
    mean = faces.mean_vector(body.vectors)
    if max(faces.distance(v, mean) for v in body.vectors) > 0.45:
        raise HTTPException(400, "Các ảnh chụp không giống cùng một người, hãy chụp lại nơi đủ sáng")
    fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == user.id))
    if fp:
        db.delete(fp)
        db.flush()
    db.add(FaceProfile(student_id=user.id, vectors_enc=faces.encrypt_vectors(body.vectors), samples=len(body.vectors)))
    audit(db, user, "face_enroll", f"{len(body.vectors)} mẫu")
    db.commit()
    return {"samples": len(body.vectors), "approved": False}


@router.delete("/me")
def delete_mine(db: Session = Depends(get_db), user: User = Depends(require("student"))):
    fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == user.id))
    if fp:
        db.delete(fp)
        audit(db, user, "face_delete")
        db.commit()
    return {"ok": True}


@router.post("/verify")
def verify(body: VerifyIn, db: Session = Depends(get_db), user: User = Depends(require("student"))):
    """Trả về mã ký số ghi kết quả so khớp; thiết bị nộp kèm lượt tập để máy chủ kiểm tra."""
    if not faces.valid_vector(body.vector):
        raise HTTPException(400, "Dữ liệu khuôn mặt không hợp lệ")
    fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == user.id))
    if not fp:
        raise HTTPException(404, "Bạn chưa đăng ký khuôn mặt")
    ok, d = faces.match(faces.decrypt_vectors(fp.vectors_enc), body.vector)
    token = make_token({"kind": "face", "sub": str(user.id), "ok": ok, "d": d, "live": body.liveness,
                        "at": datetime.now(timezone.utc).timestamp()}, 3 * 3600)
    return {"match": ok, "distance": d, "approved": fp.approved_at is not None, "token": token}


@router.get("/pending")
def pending(db: Session = Depends(get_db), user: User = Depends(require("teacher", "admin"))):
    """Hồ sơ khuôn mặt chờ giảng viên đối chiếu với ảnh thẻ."""
    q = (select(User, FaceProfile, Klass).join(FaceProfile, FaceProfile.student_id == User.id)
         .join(Enrollment, Enrollment.student_id == User.id).join(Klass, Klass.id == Enrollment.class_id)
         .where(FaceProfile.approved_at.is_(None)))
    if user.role == "teacher":
        q = q.where(Klass.teacher_id == user.id)
    seen, out = set(), []
    for u, fp, k in db.execute(q).all():
        if u.id in seen:
            continue
        seen.add(u.id)
        out.append({"student_id": u.id, "username": u.username, "full_name": u.full_name, "class": k.name,
                    "samples": fp.samples, "created_at": fp.created_at})
    return out


@router.post("/{student_id}/approve")
def approve(student_id: int, db: Session = Depends(get_db), user: User = Depends(require("teacher", "admin"))):
    fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == student_id))
    if not fp:
        raise HTTPException(404, "Sinh viên chưa đăng ký khuôn mặt")
    if user.role == "teacher" and not db.scalar(
            select(Enrollment).join(Klass, Klass.id == Enrollment.class_id)
            .where(Enrollment.student_id == student_id, Klass.teacher_id == user.id)):
        raise HTTPException(403, "Sinh viên không thuộc lớp của bạn")
    fp.approved_by, fp.approved_at = user.id, datetime.now(timezone.utc)
    audit(db, user, "face_approve", str(student_id))
    db.commit()
    return {"ok": True}
