import csv
import io

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ROLES, Enrollment, Klass, User
from ..security import audit, hash_password, require
from .auth import user_out

router = APIRouter(prefix="/api/users", tags=["users"])
admin_only = require("admin")


class UserIn(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    full_name: str = Field(min_length=1, max_length=120)
    role: str
    password: str = Field(min_length=8)


class UserPatch(BaseModel):
    full_name: str | None = None
    role: str | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=8)


class ImportIn(BaseModel):
    csv: str


@router.get("")
def list_users(role: str | None = None, db: Session = Depends(get_db), _=Depends(require("admin", "teacher"))):
    q = select(User).order_by(User.role, User.username)
    if role:
        q = q.where(User.role == role)
    return [user_out(u) for u in db.scalars(q)]


@router.post("")
def create_user(body: UserIn, db: Session = Depends(get_db), admin: User = Depends(admin_only)):
    if body.role not in ROLES:
        raise HTTPException(400, "Vai trò không hợp lệ")
    if db.scalar(select(User).where(User.username == body.username)):
        raise HTTPException(409, "Tên đăng nhập đã tồn tại")
    u = User(username=body.username.strip(), full_name=body.full_name.strip(), role=body.role,
             password_hash=hash_password(body.password))
    db.add(u)
    audit(db, admin, "user_create", body.username)
    db.commit()
    return user_out(u)


@router.patch("/{user_id}")
def update_user(user_id: int, body: UserPatch, db: Session = Depends(get_db), admin: User = Depends(admin_only)):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "Không tìm thấy tài khoản")
    if body.role is not None:
        if body.role not in ROLES:
            raise HTTPException(400, "Vai trò không hợp lệ")
        u.role = body.role
    if body.full_name is not None:
        u.full_name = body.full_name
    if body.active is not None:
        u.active = body.active
    if body.password:
        u.password_hash = hash_password(body.password)
    audit(db, admin, "user_update", u.username)
    db.commit()
    return user_out(u)


@router.post("/import")
def import_csv(body: ImportIn, db: Session = Depends(get_db), admin: User = Depends(admin_only)):
    """CSV có tiêu đề: username,full_name,role,password,class_code (class_code không bắt buộc)."""
    reader = csv.DictReader(io.StringIO(body.csv.strip()))
    need = {"username", "full_name", "role", "password"}
    if not reader.fieldnames or not need.issubset({f.strip() for f in reader.fieldnames}):
        raise HTTPException(400, "Dòng tiêu đề phải có: username,full_name,role,password (và class_code nếu cần)")
    created, updated, errors = 0, 0, []
    for i, row in enumerate(reader, start=2):
        row = {k.strip(): (v or "").strip() for k, v in row.items() if k}
        if row["role"] not in ROLES:
            errors.append(f"Dòng {i}: vai trò '{row['role']}' không hợp lệ")
            continue
        if len(row["password"]) < 8:
            errors.append(f"Dòng {i}: mật khẩu cần ít nhất 8 ký tự")
            continue
        u = db.scalar(select(User).where(User.username == row["username"]))
        if u:
            u.full_name, u.role = row["full_name"], row["role"]
            updated += 1
        else:
            u = User(username=row["username"], full_name=row["full_name"], role=row["role"],
                     password_hash=hash_password(row["password"]))
            db.add(u)
            created += 1
        db.flush()
        code = row.get("class_code")
        if code:
            k = db.scalar(select(Klass).where(Klass.code == code))
            if not k:
                errors.append(f"Dòng {i}: không có lớp mã '{code}'")
            elif u.role == "student" and not db.scalar(
                    select(Enrollment).where(Enrollment.class_id == k.id, Enrollment.student_id == u.id)):
                db.add(Enrollment(class_id=k.id, student_id=u.id))
    audit(db, admin, "user_import", f"{created} mới, {updated} cập nhật")
    db.commit()
    return {"created": created, "updated": updated, "errors": errors}
