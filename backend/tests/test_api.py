import os
import random
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["SECRET_KEY"] = "test-secret"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402
from app.scoring import score_attempt  # noqa: E402
from app.security import hash_password  # noqa: E402

PW = "matkhau123"


@pytest.fixture(scope="module")
def client():
    Base.metadata.drop_all(engine)
    with TestClient(app) as c:
        with SessionLocal() as db:
            db.add(User(username="admin", full_name="Quản trị", role="admin", password_hash=hash_password(PW)))
            db.commit()
        yield c


def login(c, username, pw=PW):
    r = c.post("/api/auth/login", json={"username": username, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def face(seed, noise=0.0):
    rnd = random.Random(seed)
    base = [rnd.uniform(-0.2, 0.2) for _ in range(128)]
    n = random.Random(seed * 1000 + int(noise * 1e6))
    return [x + n.uniform(-noise, noise) for x in base]


def reps(n, dur=2.0, faults=None):
    return [{"t": i * dur, "dur": dur + (0.3 if i % 2 else -0.2), "faults": (faults or {}).get(i, [])} for i in range(n)]


def test_full_flow(client):
    c = client
    A = login(c, "admin")
    assert c.post("/api/auth/login", json={"username": "admin", "password": "sai"}).status_code == 401

    csv = "username,full_name,role,password,class_code\n" \
          "gv01,Giảng viên A,teacher,matkhau123,\ncg01,Chuyên gia,expert,matkhau123,\n" \
          "sv01,Nguyễn Văn Minh,student,matkhau123,\nsv02,Trần Thị Lan,student,matkhau123,\nsv03,Người lớp khác,student,ngan,\n"
    r = c.post("/api/users/import", json={"csv": csv}, headers=A).json()
    assert r["created"] == 4 and len(r["errors"]) == 1

    T = login(c, "gv01")
    k = c.post("/api/classes", json={"code": "GDTC-01", "name": "Thể chất 01"}, headers=T).json()
    r = c.post(f"/api/classes/{k['id']}/students", json={"usernames": ["sv01", "sv02", "khongco"]}, headers=T).json()
    assert r == {"added": 2, "missing": ["khongco"]}

    # Tiêu chí mặc định đã được nạp, phiên bản 1
    S1 = login(c, "sv01")
    crit = c.get("/api/criteria", headers=S1).json()
    assert set(crit) == {"situp", "pushup", "squat", "lunge", "plank"} and crit["squat"]["version"] == 1

    # Sinh viên không được tạo lớp hay giao bài
    assert c.post("/api/classes", json={"code": "X", "name": "X"}, headers=S1).status_code == 403

    prac = c.post(f"/api/classes/{k['id']}/assignments", headers=T, json={
        "title": "Squat 10 lần", "exercise": "squat", "goal_type": "reps", "goal_value": 10}).json()
    test = c.post(f"/api/classes/{k['id']}/assignments", headers=T, json={
        "title": "Kiểm tra chống đẩy", "exercise": "pushup", "kind": "test", "goal_type": "reps",
        "goal_value": 10, "max_attempts": 1}).json()
    assert c.post(f"/api/classes/{k['id']}/assignments", headers=T, json={
        "title": "Plank", "exercise": "plank", "goal_type": "reps", "goal_value": 10}).status_code == 400
    assert len(c.get("/api/assignments/mine", headers=S1).json()) == 2

    # Bài luyện tập: máy chủ tự tính điểm từ nhật ký, bỏ qua mã lỗi lạ
    r = c.post("/api/attempts", headers=S1, json={
        "assignment_id": prac["id"], "exercise": "squat", "criteria_version": 1, "duration_sec": 25,
        "active_sec": 25, "rep_log": reps(10, faults={0: ["depth"], 1: ["khong-co"]})}).json()
    assert r["reps"] == 10 and r["status"] == "submitted"
    assert r["quality"] == 97.0 and r["score"] == round(60 + 0.4 * 97, 1)
    assert r["faults"] == {"depth": 1}

    # Bài kiểm tra cần khuôn mặt: chưa đăng ký -> gắn cờ, không tự đánh trượt
    assert c.post("/api/faces/enroll", headers=S1, json={"vectors": [face(1)] * 3}).status_code == 403
    c.post("/api/faces/consent", headers=S1, json={"consent": True})
    assert c.post("/api/faces/enroll", headers=S1, json={"vectors": [face(1, .01), face(1, .02), face(2)]}).status_code == 400
    assert c.post("/api/faces/enroll", headers=S1, json={"vectors": [face(1, .01), face(1, .02), face(1, .03)]}).status_code == 200
    pend = c.get("/api/faces/pending", headers=T).json()
    assert [p["username"] for p in pend] == ["sv01"]
    assert c.post(f"/api/faces/{pend[0]['student_id']}/approve", headers=T).status_code == 200

    good = c.post("/api/faces/verify", headers=S1, json={"vector": face(1, .015), "liveness": True}).json()
    other = c.post("/api/faces/verify", headers=S1, json={"vector": face(7), "liveness": True}).json()
    assert good["match"] and not other["match"]

    r = c.post("/api/attempts", headers=S1, json={
        "assignment_id": test["id"], "exercise": "pushup", "criteria_version": 1, "duration_sec": 22,
        "active_sec": 22, "rep_log": reps(10), "face_tokens": [good["token"], other["token"]]}).json()
    assert r["status"] == "flagged" and [f["code"] for f in r["flags"]] == ["face_mismatch"]
    # Hết lượt
    assert c.post("/api/attempts", headers=S1, json={
        "assignment_id": test["id"], "exercise": "pushup", "criteria_version": 1, "duration_sec": 20,
        "rep_log": reps(10)}).status_code == 400

    # Mã khuôn mặt của người khác không có giá trị
    S2 = login(c, "sv02")
    r = c.post("/api/attempts", headers=S2, json={
        "assignment_id": test["id"], "exercise": "pushup", "criteria_version": 1, "duration_sec": 20,
        "rep_log": reps(10), "face_tokens": [good["token"]]}).json()
    assert "no_face" in [f["code"] for f in r["flags"]]

    # Buổi tập trên lớp, bán tự động: chờ giảng viên xác nhận
    roster = c.get(f"/api/classes/{k['id']}", headers=T).json()["roster"]
    ids = {s["username"]: s["id"] for s in roster}
    r = c.post("/api/attempts/semi", headers=T, json={
        "class_id": k["id"], "exercise": "squat", "criteria_version": 1, "goal_type": "time", "goal_value": 30,
        "entries": [{"student_id": ids["sv01"], "duration_sec": 30, "active_sec": 27, "rep_log": reps(12)},
                    {"student_id": ids["sv02"], "duration_sec": 30, "active_sec": 30, "rep_log": reps(13)}]}).json()
    assert [a["status"] for a in r] == ["pending", "pending"] and r[0]["completion"] == 0.9
    rv = c.post(f"/api/attempts/{r[0]['id']}/review", headers=T, json={"status": "confirmed"}).json()
    assert rv["status"] == "confirmed"

    # Sinh viên chỉ thấy lượt của mình
    assert c.get(f"/api/attempts/{r[1]['id']}", headers=S1).status_code == 403
    csv_out = c.get(f"/api/classes/{k['id']}/results.csv", headers=T)
    assert csv_out.status_code == 200 and "Nguyễn Văn Minh" in csv_out.text

    # Chuyên gia phát hành phiên bản tiêu chí mới
    E = login(c, "cg01")
    cfg = crit["squat"]["config"] | {"rest_above": 170}
    assert c.post("/api/criteria/squat", headers=E, json={"config": cfg | {"active_below": 175}}).status_code == 400
    d = c.post("/api/criteria/squat", headers=E, json={"config": cfg, "note": "nâng ngưỡng đứng thẳng"}).json()
    assert d["version"] == 2 and d["status"] == "draft"
    assert c.get("/api/criteria", headers=S1).json()["squat"]["version"] == 1
    c.post("/api/criteria/squat/2/publish", headers=E)
    assert c.get("/api/criteria", headers=S1).json()["squat"]["version"] == 2

    # Rút lại đồng ý thì hồ sơ khuôn mặt bị xoá
    c.post("/api/faces/consent", headers=S1, json={"consent": False})
    assert c.post("/api/faces/verify", headers=S1, json={"vector": face(1)}).status_code == 404


def test_scoring_flags():
    cfg = {"type": "reps", "min_rep_sec": 0.8, "faults": [{"key": "depth", "penalty": 30}]}
    robotic = [{"t": i * 1.5, "dur": 1.5, "faults": []} for i in range(10)]
    r = score_attempt(cfg, "reps", 10, 16, 16, robotic, [{"type": "multi_person", "t": 3}])
    assert {f["code"] for f in r.flags} == {"robotic", "multi_person"}
    fast = [{"t": i * 0.5, "dur": 0.5, "faults": []} for i in range(4)]
    assert [f["code"] for f in score_attempt(cfg, "reps", 10, 3, 3, fast, []).flags] == ["too_fast"]

    hold = {"type": "hold", "faults": [{"key": "sag", "penalty": 0}]}
    log = [{"t": 0, "dur": 40, "ok": True}, {"t": 40, "dur": 10, "ok": False, "fault": "sag"}, {"t": 50, "dur": 20, "ok": True}]
    r = score_attempt(hold, "time", 60, 70, 0, log, [])
    assert r.active_sec == 60 and r.completion == 1.0 and r.faults == {"sag": 1}
    assert r.quality == round(100 * 60 / 70, 1)
