import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import EXERCISES, Criteria, User
from ..security import audit, current_user, require

router = APIRouter(prefix="/api/criteria", tags=["criteria"])
MEASURES = {"metric", "torso_lean", "hip_offset", "knee_ankle_ratio", "wrist_ear"}


class CriteriaIn(BaseModel):
    config: dict
    note: str = ""


def validate_config(exercise: str, c: dict) -> None:
    """Kiểm tra đủ trường để thiết bị chạy được; báo lỗi bằng tiếng Việt cho chuyên gia."""
    def bad(msg):
        raise HTTPException(400, f"Tiêu chí {exercise}: {msg}")

    if c.get("type") not in ("reps", "hold"):
        bad("type phải là 'reps' hoặc 'hold'")
    if not c.get("name"):
        bad("thiếu tên bài")
    if c["type"] == "reps":
        m = c.get("metric") or {}
        if m.get("measure") != "angle" or len(m.get("joints", [])) != 3:
            bad("metric phải là góc của 3 khớp")
        if not (0 < float(c.get("active_below", 0)) < float(c.get("rest_above", 0)) <= 180):
            bad("cần 0 < active_below < rest_above ≤ 180")
    keys = set()
    for f in c.get("faults", []):
        for k in ("key", "label", "cue", "measure", "op", "value"):
            if k not in f:
                bad(f"lỗi '{f.get('key', '?')}' thiếu trường {k}")
        if f["measure"] not in MEASURES:
            bad(f"lỗi '{f['key']}' dùng phép đo không hỗ trợ: {f['measure']}")
        if f["op"] not in (">", "<"):
            bad(f"lỗi '{f['key']}': op phải là '>' hoặc '<'")
        if f["key"] in keys:
            bad(f"trùng mã lỗi '{f['key']}'")
        keys.add(f["key"])


def crit_out(c: Criteria) -> dict:
    return {"exercise": c.exercise, "version": c.version, "status": c.status, "config": c.config, "note": c.note,
            "created_at": c.created_at, "published_at": c.published_at}


def published(db: Session, exercise: str) -> Criteria | None:
    return db.scalar(select(Criteria).where(Criteria.exercise == exercise, Criteria.status == "published")
                     .order_by(Criteria.version.desc()))


def seed_defaults(db: Session) -> None:
    if db.scalar(select(func.count(Criteria.id))):
        return
    data = json.loads(settings.criteria_defaults.read_text(encoding="utf-8"))
    for ex in EXERCISES:
        validate_config(ex, data[ex])
        db.add(Criteria(exercise=ex, version=1, status="published", config=data[ex],
                        note="Bản nháp ban đầu, chờ chuyên gia hiệu chỉnh", published_at=datetime.now(timezone.utc)))
    db.commit()


@router.get("")
def list_published(db: Session = Depends(get_db), _: User = Depends(current_user)):
    out = {}
    for ex in EXERCISES:
        c = published(db, ex)
        if c:
            out[ex] = crit_out(c)
    return out


@router.get("/{exercise}/versions")
def versions(exercise: str, db: Session = Depends(get_db), _=Depends(require("expert", "admin", "teacher"))):
    return [crit_out(c) for c in db.scalars(select(Criteria).where(Criteria.exercise == exercise)
                                            .order_by(Criteria.version.desc()))]


@router.post("/{exercise}")
def new_draft(exercise: str, body: CriteriaIn, db: Session = Depends(get_db), user: User = Depends(require("expert", "admin"))):
    if exercise not in EXERCISES:
        raise HTTPException(404, "Bài không có trong giai đoạn 1")
    validate_config(exercise, body.config)
    last = db.scalar(select(func.max(Criteria.version)).where(Criteria.exercise == exercise)) or 0
    c = Criteria(exercise=exercise, version=last + 1, status="draft", config=body.config, note=body.note,
                 created_by=user.id)
    db.add(c)
    audit(db, user, "criteria_draft", f"{exercise} v{c.version}")
    db.commit()
    return crit_out(c)


@router.post("/{exercise}/{version}/publish")
def publish(exercise: str, version: int, db: Session = Depends(get_db), user: User = Depends(require("expert", "admin"))):
    c = db.scalar(select(Criteria).where(Criteria.exercise == exercise, Criteria.version == version))
    if not c:
        raise HTTPException(404, "Không tìm thấy phiên bản")
    for old in db.scalars(select(Criteria).where(Criteria.exercise == exercise, Criteria.status == "published")):
        old.status = "retired"
    c.status, c.published_at = "published", datetime.now(timezone.utc)
    audit(db, user, "criteria_publish", f"{exercise} v{version}")
    db.commit()
    return crit_out(c)


@router.get("/{exercise}/calibrate")
def calibrate(exercise: str, db: Session = Depends(get_db), _: User = Depends(require("expert", "admin"))):
    """Đề xuất ngưỡng từ các lần tập đã gán nhãn, so với bản đang phát hành."""
    from ..calibrate import suggest
    from ..models import RepLabel

    c = published(db, exercise)
    if not c:
        raise HTTPException(404, "Chưa có tiêu chí phát hành")
    labels = [{"counted_ok": lb.counted_ok, "faults": lb.faults, "measures": lb.measures}
              for lb in db.scalars(select(RepLabel).where(RepLabel.exercise == exercise))]
    return {"version": c.version, **suggest(c.config, labels)}
