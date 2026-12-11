from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import FaceProfile, User
from ..security import audit, current_user, hash_password, login_token, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginIn(BaseModel):
    username: str
    password: str


class PasswordIn(BaseModel):
    old_password: str
    new_password: str = Field(min_length=8)


def user_out(u: User, db: Session | None = None) -> dict:
    out = {"id": u.id, "username": u.username, "full_name": u.full_name, "role": u.role,
           "active": u.active, "consent_face": u.consent_face, "guardian_consent": u.guardian_consent}
    if db is not None and u.role == "student":
        fp = db.scalar(select(FaceProfile).where(FaceProfile.student_id == u.id))
        out["face"] = None if not fp else {"samples": fp.samples, "approved": fp.approved_at is not None}
    return out


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(User.username == body.username.strip()))
    if not u or not u.active or not verify_password(body.password, u.password_hash):
        raise HTTPException(401, "Sai tên đăng nhập hoặc mật khẩu")
    audit(db, u, "login")
    db.commit()
    return {"token": login_token(u), "user": user_out(u, db)}


@router.post("/refresh")
def refresh(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Gia hạn mã đăng nhập khi có mạng, để điện thoại dùng tiếp được ở sân không có mạng."""
    return {"token": login_token(user), "user": user_out(user, db)}


@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return user_out(user, db)


@router.post("/password")
def change_password(body: PasswordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not verify_password(body.old_password, user.password_hash):
        raise HTTPException(400, "Mật khẩu cũ không đúng")
    user.password_hash = hash_password(body.new_password)
    audit(db, user, "password_change")
    db.commit()
    return {"ok": True}
