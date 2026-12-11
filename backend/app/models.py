from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

ROLES = ("admin", "teacher", "expert", "student")
EXERCISES = ("situp", "pushup", "squat", "lunge", "plank")


def now() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(16))
    password_hash: Mapped[str] = mapped_column(String(100))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Đồng ý riêng cho từng mục đích (Luật BVDLCN 91/2025/QH15)
    consent_face: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_face_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    guardian_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Klass(Base):
    __tablename__ = "classes"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    teacher: Mapped[User] = relationship()


class Enrollment(Base):
    __tablename__ = "enrollments"
    __table_args__ = (UniqueConstraint("class_id", "student_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    class_id: Mapped[int] = mapped_column(ForeignKey("classes.id", ondelete="CASCADE"), index=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    student: Mapped[User] = relationship()


class Criteria(Base):
    """Bộ tiêu chí chấm của một bài, có số phiên bản. Chỉ bản published được dùng để chấm."""

    __tablename__ = "criteria"
    __table_args__ = (UniqueConstraint("exercise", "version"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    exercise: Mapped[str] = mapped_column(String(16), index=True)
    version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default="draft")  # draft | published | retired
    config: Mapped[dict] = mapped_column(JSON)
    note: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Assignment(Base):
    __tablename__ = "assignments"
    id: Mapped[int] = mapped_column(primary_key=True)
    class_id: Mapped[int] = mapped_column(ForeignKey("classes.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    exercise: Mapped[str] = mapped_column(String(16))
    kind: Mapped[str] = mapped_column(String(16), default="practice")  # practice | test
    goal_type: Mapped[str] = mapped_column(String(8), default="reps")  # reps | time
    goal_value: Mapped[int] = mapped_column(Integer)
    max_attempts: Mapped[int] = mapped_column(Integer, default=0)  # 0 = không giới hạn
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Attempt(Base):
    """Một lượt tập đã nộp. Máy chủ tự tính lại điểm từ nhật ký từng lần (rep_log) theo tiêu chí."""

    __tablename__ = "attempts"
    id: Mapped[int] = mapped_column(primary_key=True)
    assignment_id: Mapped[int | None] = mapped_column(ForeignKey("assignments.id"), nullable=True, index=True)
    class_id: Mapped[int | None] = mapped_column(ForeignKey("classes.id"), nullable=True, index=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    submitted_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    exercise: Mapped[str] = mapped_column(String(16))
    criteria_version: Mapped[int] = mapped_column(Integer)
    id_mode: Mapped[str] = mapped_column(String(8))  # auto | semi
    source: Mapped[str] = mapped_column(String(8), default="live")  # live | upload
    goal_type: Mapped[str] = mapped_column(String(8))
    goal_value: Mapped[int] = mapped_column(Integer)
    duration_sec: Mapped[float] = mapped_column(Float, default=0)
    active_sec: Mapped[float] = mapped_column(Float, default=0)
    reps: Mapped[int] = mapped_column(Integer, default=0)
    quality: Mapped[float] = mapped_column(Float, default=0)
    completion: Mapped[float] = mapped_column(Float, default=0)
    score: Mapped[float] = mapped_column(Float, default=0)
    faults: Mapped[dict] = mapped_column(JSON, default=dict)
    rep_log: Mapped[list] = mapped_column(JSON, default=list)
    events: Mapped[list] = mapped_column(JSON, default=list)
    flags: Mapped[list] = mapped_column(JSON, default=list)
    face_checks: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(16), default="submitted")  # submitted | flagged | pending | confirmed | rejected
    # Mã do thiết bị tạo khi tập không có mạng: gửi lại nhiều lần cũng chỉ lưu một lượt
    client_id: Mapped[str | None] = mapped_column(String(80), unique=True, nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    review_note: Mapped[str] = mapped_column(Text, default="")
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    student: Mapped[User] = relationship(foreign_keys=[student_id])


class FaceProfile(Base):
    """Chỉ lưu vector đặc trưng đã mã hoá, không lưu ảnh."""

    __tablename__ = "face_profiles"
    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    vectors_enc: Mapped[bytes] = mapped_column(LargeBinary)
    samples: Mapped[int] = mapped_column(Integer)
    approved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(64))
    target: Mapped[str] = mapped_column(String(120), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class VideoJob(Base):
    """Một video gửi lên máy chủ để chấm lại bằng mô hình tư thế nặng hơn (khiếu nại, nghi vấn, gán nhãn)."""

    __tablename__ = "video_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    exercise: Mapped[str] = mapped_column(String(16))
    attempt_id: Mapped[int | None] = mapped_column(ForeignKey("attempts.id"), nullable=True, index=True)
    class_id: Mapped[int | None] = mapped_column(ForeignKey("classes.id"), nullable=True, index=True)
    student_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    uploaded_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    purpose: Mapped[str] = mapped_column(String(16), default="recheck")  # recheck | label
    note: Mapped[str] = mapped_column(Text, default="")
    filename: Mapped[str] = mapped_column(String(200))
    size: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(16), default="queued", index=True)  # queued | processing | done | failed
    error: Mapped[str] = mapped_column(Text, default="")
    criteria_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    model: Mapped[str] = mapped_column(String(64), default="")
    result: Mapped[dict] = mapped_column(JSON, default=dict)
    video_deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RepLabel(Base):
    """Nhãn của chuyên gia cho một lần tập trong video đã xử lý: lỗi nào thật sự có.

    measures là giá trị đo của lần đó (sao từ kết quả xử lý), dùng để đề xuất ngưỡng mới.
    """

    __tablename__ = "rep_labels"
    __table_args__ = (UniqueConstraint("job_id", "rep_index"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("video_jobs.id", ondelete="CASCADE"), index=True)
    rep_index: Mapped[int] = mapped_column(Integer)
    exercise: Mapped[str] = mapped_column(String(16), index=True)
    counted_ok: Mapped[bool] = mapped_column(Boolean, default=True)  # lần này có đúng là một lần hợp lệ không
    faults: Mapped[dict] = mapped_column(JSON, default=dict)  # {fault_key: true/false}
    measures: Mapped[dict] = mapped_column(JSON, default=dict)
    labeled_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    labeled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
