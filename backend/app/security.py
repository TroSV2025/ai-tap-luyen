from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import AuditLog, User

ALGO = "HS256"
bearer = HTTPBearer(auto_error=False)


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode(), hashed.encode())
    except ValueError:
        return False


def make_token(claims: dict, seconds: int) -> str:
    payload = {**claims, "exp": datetime.now(timezone.utc) + timedelta(seconds=seconds)}
    return jwt.encode(payload, settings.secret_key, algorithm=ALGO)


def read_token(token: str, kind: str) -> dict:
    try:
        data = jwt.decode(token, settings.secret_key, algorithms=[ALGO])
    except jwt.PyJWTError as e:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Phiên đăng nhập không hợp lệ hoặc đã hết hạn") from e
    if data.get("kind") != kind:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sai loại mã")
    return data


def login_token(user: User) -> str:
    return make_token({"sub": str(user.id), "role": user.role, "kind": "login"}, settings.token_hours * 3600)


def current_user(cred: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)) -> User:
    if not cred:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Chưa đăng nhập")
    data = read_token(cred.credentials, "login")
    user = db.get(User, int(data["sub"]))
    if not user or not user.active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Tài khoản không còn hiệu lực")
    return user


def require(*roles: str):
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Không có quyền thực hiện thao tác này")
        return user

    return dep


def audit(db: Session, user: User | None, action: str, target: str = "") -> None:
    db.add(AuditLog(user_id=user.id if user else None, action=action, target=target))
