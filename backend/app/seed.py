"""Tạo tài khoản quản trị đầu tiên và (tuỳ chọn) dữ liệu mẫu để chạy thử.

    python -m app.seed --admin-password 'MatKhauManh123'
    python -m app.seed --admin-password '...' --demo   # thêm 1 giảng viên, 1 chuyên gia, 1 lớp, 5 sinh viên
"""
import argparse

from sqlalchemy import select

from .db import Base, SessionLocal, engine
from .models import Enrollment, Klass, User
from .routers.criteria import seed_defaults
from .security import hash_password


def upsert(db, username, full_name, role, password):
    u = db.scalar(select(User).where(User.username == username))
    if not u:
        u = User(username=username, full_name=full_name, role=role, password_hash=hash_password(password))
        db.add(u)
        db.flush()
    return u


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--admin-password", required=True)
    p.add_argument("--demo", action="store_true")
    p.add_argument("--demo-password", default="tapluyen123")
    a = p.parse_args()
    if len(a.admin_password) < 8:
        raise SystemExit("Mật khẩu quản trị cần ít nhất 8 ký tự")
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_defaults(db)
        upsert(db, "admin", "Quản trị hệ thống", "admin", a.admin_password)
        if a.demo:
            t = upsert(db, "gv01", "Giảng viên Thể chất", "teacher", a.demo_password)
            upsert(db, "cg01", "Chuyên gia Huấn luyện", "expert", a.demo_password)
            k = db.scalar(select(Klass).where(Klass.code == "GDTC-01"))
            if not k:
                k = Klass(code="GDTC-01", name="Giáo dục thể chất 01", teacher_id=t.id)
                db.add(k)
                db.flush()
            for i, name in enumerate(["Nguyễn Văn Minh", "Trần Thị Lan", "Lê Hoàng Nam", "Phạm Thu Hà", "Vũ Đức Anh"], 1):
                s = upsert(db, f"sv{i:02d}", name, "student", a.demo_password)
                if not db.scalar(select(Enrollment).where(Enrollment.class_id == k.id, Enrollment.student_id == s.id)):
                    db.add(Enrollment(class_id=k.id, student_id=s.id))
        db.commit()
    print("Xong. Đăng nhập bằng tài khoản 'admin'." + (" Tài khoản mẫu: gv01, cg01, sv01..sv05." if a.demo else ""))


if __name__ == "__main__":
    main()
