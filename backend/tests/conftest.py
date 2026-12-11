import os
import tempfile

# Đặt trước khi nạp app: CSDL và thư mục video tạm cho kiểm thử
_tmp = tempfile.mkdtemp()
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ.setdefault("SECRET_KEY", "test-secret")
os.environ.setdefault("VIDEO_DIR", f"{_tmp}/videos")
os.environ.setdefault("MODEL_DIR", f"{_tmp}/models")
