from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Enrollment, FaceProfile, Klass, User
from ..security import audit, current_user, require

router = APIRouter(prefix="/api/classes", tags=["classes"])


class ClassIn(BaseModel):
    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    teacher_username: str | None = None  # quản trị có thể gán giảng viên khác


class StudentsIn(BaseModel):
    usernames: list[str]


def class_out(k: Klass, db: Session) -> dict:
    n = len(db.scalars(select(Enrollment.id).where(Enrollment.class_id == k.id)).all())
    return {"id": k.id, "code": k.code, "name": k.name, "teacher": k.teacher.full_name if k.teacher else "",
            "teacher_id": k.teacher_id, "students": n}


def get_class_for(db: Session, class_id: int, user: User) -> Klass:
    """Giảng viên chỉ thấy lớp mình; sinh viên chỉ thấy lớp mình học; quản trị thấy tất cả."""
    k = db.get(Klass, class_id)
    if not k:
        raise HTTPException(404, "Không tìm thấy lớp")
    if user.role == "admin":
        return k
    if user.role == "teacher" and k.teacher_id == user.id:
        return k
    if user.role == "student" and db.scalar(
            select(Enrollment).where(Enrollment.class_id == k.id, Enrollment.student_id == user.id)):
        return k
    raise HTTPException(403, "Bạn không thuộc lớp này")


@router.get("")
def list_classes(db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(Klass).order_by(Klass.code)
    if user.role == "teacher":
        q = q.where(Klass.teacher_id == user.id)
    elif user.role == "student":
        q = q.join(Enrollment, Enrollment.class_id == Klass.id).where(Enrollment.student_id == user.id)
    elif user.role != "admin":
        return []
    return [class_out(k, db) for k in db.scalars(q)]


@router.post("")
def create_class(body: ClassIn, db: Session = Depends(get_db), user: User = Depends(require("admin", "teacher"))):
    if db.scalar(select(Klass).where(Klass.code == body.code)):
        raise HTTPException(409, "Mã lớp đã tồn tại")
    teacher = user
    if body.teacher_username and user.role == "admin":
        teacher = db.scalar(select(User).where(User.username == body.teacher_username, User.role == "teacher"))
        if not teacher:
            raise HTTPException(400, "Không tìm thấy giảng viên")
    k = Klass(code=body.code.strip(), name=body.name.strip(), teacher_id=teacher.id)
    db.add(k)
    audit(db, user, "class_create", body.code)
    db.commit()
    return class_out(k, db)


@router.get("/{class_id}")
def class_detail(class_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    k = get_class_for(db, class_id, user)
    out = class_out(k, db)
    if user.role in ("admin", "teacher"):
        rows = db.execute(select(User, FaceProfile).join(Enrollment, Enrollment.student_id == User.id)
                          .outerjoin(FaceProfile, FaceProfile.student_id == User.id)
                          .where(Enrollment.class_id == k.id).order_by(User.full_name)).all()
        out["roster"] = [{"id": u.id, "username": u.username, "full_name": u.full_name,
                          "consent_face": u.consent_face,
                          "face": None if not fp else {"samples": fp.samples, "approved": fp.approved_at is not None}}
                         for u, fp in rows]
    return out


@router.post("/{class_id}/students")
def add_students(class_id: int, body: StudentsIn, db: Session = Depends(get_db),
                 user: User = Depends(require("admin", "teacher"))):
    k = get_class_for(db, class_id, user)
    added, missing = 0, []
    for name in {n.strip() for n in body.usernames if n.strip()}:
        s = db.scalar(select(User).where(User.username == name, User.role == "student"))
        if not s:
            missing.append(name)
            continue
        if not db.scalar(select(Enrollment).where(Enrollment.class_id == k.id, Enrollment.student_id == s.id)):
            db.add(Enrollment(class_id=k.id, student_id=s.id))
            added += 1
    audit(db, user, "class_add_students", f"{k.code}: {added}")
    db.commit()
    return {"added": added, "missing": sorted(missing)}


@router.delete("/{class_id}/students/{student_id}")
def remove_student(class_id: int, student_id: int, db: Session = Depends(get_db),
                   user: User = Depends(require("admin", "teacher"))):
    k = get_class_for(db, class_id, user)
    e = db.scalar(select(Enrollment).where(Enrollment.class_id == k.id, Enrollment.student_id == student_id))
    if e:
        db.delete(e)
        audit(db, user, "class_remove_student", f"{k.code}: {student_id}")
        db.commit()
    return {"ok": True}
