"""Cấu hình đọc từ biến môi trường (xem .env.example)."""
import base64
import hashlib
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class Settings:
    def __init__(self) -> None:
        self.database_url = os.getenv("DATABASE_URL", "sqlite:///./alpha.db")
        self.secret_key = os.getenv("SECRET_KEY", "doi-khoa-nay-khi-trien-khai")
        # Khoá mã hoá vector khuôn mặt, tách riêng khỏi SECRET_KEY
        self.face_key = os.getenv("FACE_KEY", "")
        self.token_hours = int(os.getenv("TOKEN_HOURS", "12"))
        self.cors_origins = [o for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o]
        self.criteria_defaults = Path(os.getenv("CRITERIA_DEFAULTS", str(ROOT / "criteria" / "defaults.json")))
        # Ngưỡng khoảng cách khuôn mặt (face-api, vector 128 số). Nhỏ hơn = khắt khe hơn.
        self.face_threshold = float(os.getenv("FACE_THRESHOLD", "0.5"))
        # Bài kiểm tra: khoảng cách tối đa giữa hai lần xác thực khuôn mặt (giây)
        self.face_recheck_gap = float(os.getenv("FACE_RECHECK_GAP", "30"))
        # Video gửi lên để chấm lại: nơi lưu, dung lượng tối đa, số ngày giữ trước khi tự xoá
        self.video_dir = Path(os.getenv("VIDEO_DIR", str(ROOT / "data" / "videos")))
        self.video_max_mb = int(os.getenv("VIDEO_MAX_MB", "200"))
        self.video_keep_days = int(os.getenv("VIDEO_KEEP_DAYS", "30"))
        # Mô hình tư thế cho máy chủ (tệp .task của MediaPipe); tự tải nếu chưa có
        self.model_dir = Path(os.getenv("MODEL_DIR", str(ROOT / "data" / "models")))
        self.pose_model = os.getenv("POSE_MODEL", "heavy")  # lite | full | heavy
        # Thời gian thiết bị được phép giữ kết quả chưa đồng bộ (giờ); quá hạn thì gắn cờ
        self.offline_max_hours = float(os.getenv("OFFLINE_MAX_HOURS", "72"))

    def fernet_key(self) -> bytes:
        """Khoá Fernet: dùng FACE_KEY nếu có, nếu không suy ra từ SECRET_KEY (chỉ hợp cho môi trường thử)."""
        if self.face_key:
            return self.face_key.encode()
        digest = hashlib.sha256(("face:" + self.secret_key).encode()).digest()
        return base64.urlsafe_b64encode(digest)


settings = Settings()
