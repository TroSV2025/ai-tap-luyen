from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import EXERCISES, Assignment, Attempt, Enrollment, Klass, User
from ..security import audit, current_user, require
from .classes import get_class_for

router = APIRouter(prefix="/api", tags=["assignments"])


class AssignmentIn(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    exercise: str
    kind: str = "practice"
    goal_type: str = "reps"
    goal_value: int = Field(gt=0, le=3600)
    max_attempts: int = Field(default=0, ge=0, le=20)
    due_at: datetime | None = None


def a_out(a: Assignment, mine: list[Attempt] | None = None) -> dict:
    out = {"id": a.id, "class_id": a.class_id, "title": a.title, "exercise": a.exercise, "kind": a.kind,
           "goal_type": a.goal_type, "goal_value": a.goal_value, "max_attempts": a.max_attempts,
           "due_at": a.due_at, "created_at": a.created_at}
    if mine is not None:
        best = max(mine, key=lambda x: x.score, default=None)
        out["my_attempts"] = len(mine)
        out["my_best"] = None if not best else {"score": best.score, "reps": best.reps, "status": best.status}
    return out


@router.get("/classes/{class_id}/assignments")
def list_for_class(class_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    k = get_class_for(db, class_id, user)
    return [a_out(a) for a in db.scalars(select(Assignment).where(Assignment.class_id == k.id)
                                         .order_by(Assignment.created_at.desc()))]


@router.post("/classes/{class_id}/assignments")
def create(class_id: int, body: AssignmentIn, db: Session = Depends(get_db),
           user: User = Depends(require("teacher", "admin"))):
    k = get_class_for(db, class_id, user)
    if body.exercise not in EXERCISES:
        raise HTTPException(400, "Bài không hợp lệ")
    if body.kind not in ("practice", "test") or body.goal_type not in ("reps", "time"):
        raise HTTPException(400, "Loại bài hoặc kiểu mục tiêu không hợp lệ")
    if body.exercise == "plank" and body.goal_type != "time":
        raise HTTPException(400, "Plank chỉ giao theo thời gian giữ")
    a = Assignment(class_id=k.id, created_by=user.id, **body.model_dump())
    db.add(a)
    audit(db, user, "assignment_create", f"{k.code}: {body.title}")
    db.commit()
    return a_out(a)


@router.get("/assignments/mine")
def mine(db: Session = Depends(get_db), user: User = Depends(require("student"))):
    rows = db.scalars(select(Assignment).join(Enrollment, Enrollment.class_id == Assignment.class_id)
                      .where(Enrollment.student_id == user.id).order_by(Assignment.due_at.is_(None), Assignment.due_at))
    out = []
    for a in rows:
        atts = db.scalars(select(Attempt).where(Attempt.assignment_id == a.id, Attempt.student_id == user.id)).all()
        d = a_out(a, list(atts))
        k = db.get(Klass, a.class_id)
        d["class_name"] = k.name if k else ""
        out.append(d)
    return out


@router.get("/assignments/{assignment_id}")
def detail(assignment_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    a = db.get(Assignment, assignment_id)
    if not a:
        raise HTTPException(404, "Không tìm thấy bài")
    get_class_for(db, a.class_id, user)
    mine_ = None
    if user.role == "student":
        mine_ = list(db.scalars(select(Attempt).where(Attempt.assignment_id == a.id, Attempt.student_id == user.id)))
    return a_out(a, mine_)
