"""Đồng bộ kết quả tập không có mạng, xử lý video ở máy chủ, gán nhãn và đề xuất ngưỡng."""
import io
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import Base, SessionLocal, engine
from app.main import app
from app.models import User
from app.pose import set_backend
from app.security import hash_password
from app.worker import run_one

PW = "matkhau123"
FIX = json.loads((Path(__file__).parent / "fixtures" / "engine_parity.json").read_text())
CASE = {c["name"]: c for c in FIX}


class FakeBackend:
    """Thay mô hình thật: trả về khung xương mô phỏng của một tình huống trong dữ liệu đối chiếu."""
    name = "fake"

    def __init__(self, case, repeat=1):
        self.case, self.repeat = case, repeat

    def frames(self, path):
        assert Path(path).exists()
        span = self.case["frames"][-1][0] + 1 / 15
        for k in range(self.repeat):
            for t, P in self.case["frames"]:
                yield round(t + k * span, 3), P, 1


@pytest.fixture(scope="module")
def c():
    Base.metadata.drop_all(engine)
    with TestClient(app) as client:
        with SessionLocal() as db:
            db.add(User(username="admin", full_name="Quản trị", role="admin", password_hash=hash_password(PW)))
            db.commit()
        yield client
    set_backend(None)


def login(c, u):
    r = c.post("/api/auth/login", json={"username": u, "password": PW})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def video(c, H, **form):
    files = {"file": ("bai.mp4", io.BytesIO(b"\x00" * 2048), "video/mp4")}
    return c.post("/api/videos", files=files, data={k: str(v) for k, v in form.items()}, headers=H)


def test_offline_sync_and_server_recheck(c):
    A = login(c, "admin")
    csv = ("username,full_name,role,password,class_code\n"
           "gv09,Giảng viên,teacher,matkhau123,\ncg09,Chuyên gia,expert,matkhau123,\n"
           "sv91,Lê Minh,student,matkhau123,\nsv92,Phạm Lan,student,matkhau123,\n")
    assert c.post("/api/users/import", json={"csv": csv}, headers=A).json()["created"] == 4
    T, E, S = login(c, "gv09"), login(c, "cg09"), login(c, "sv91")
    k = c.post("/api/classes", json={"code": "OFF-1", "name": "Lớp thử"}, headers=T).json()
    c.post(f"/api/classes/{k['id']}/students", json={"usernames": ["sv91", "sv92"]}, headers=T)
    roster = {s["username"]: s["id"] for s in c.get(f"/api/classes/{k['id']}", headers=T).json()["roster"]}
    crit = c.get("/api/criteria", headers=T).json()["squat"]

    # Gia hạn mã đăng nhập
    r = c.post("/api/auth/refresh", headers=T)
    assert r.status_code == 200 and r.json()["token"]

    # Buổi tập ở sân không có mạng, gửi sau 2 giờ, gửi lại hai lần (mạng chập chờn) vẫn chỉ lưu một lần
    rep = lambda i, f=(): {"t": i * 2.5, "dur": 2.1 + 0.1 * (i % 3), "faults": list(f), "min": 85, "m": {"depth": 85}}
    body = {"class_id": k["id"], "exercise": "squat", "criteria_version": crit["version"], "goal_type": "reps",
            "goal_value": 3, "client_id": "buoi-1", "finished_at": (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat(),
            "entries": [{"student_id": roster["sv91"], "duration_sec": 9, "active_sec": 8, "rep_log": [rep(i) for i in range(3)], "events": []},
                        {"student_id": roster["sv92"], "duration_sec": 9, "active_sec": 8, "rep_log": [rep(0, ["depth"])], "events": []}]}
    first = c.post("/api/attempts/semi", json=body, headers=T).json()
    again = c.post("/api/attempts/semi", json=body, headers=T).json()
    assert len(first) == 2 and sorted(a["id"] for a in first) == sorted(a["id"] for a in again)
    assert len(c.get(f"/api/classes/{k['id']}/attempts", headers=T).json()) == 2
    assert all(any(f["code"] == "offline_sync" for f in a["flags"]) for a in first)

    # Sinh viên luyện tập không mạng: cờ offline_sync chỉ để biết, không chuyển sang "cần xem lại"
    sbody = {"exercise": "squat", "criteria_version": crit["version"], "goal_type": "reps", "goal_value": 3,
             "duration_sec": 9, "active_sec": 8, "rep_log": [rep(i) for i in range(3)], "events": [],
             "client_id": "tap-1", "finished_at": (datetime.now(timezone.utc) - timedelta(minutes=40)).isoformat()}
    a1 = c.post("/api/attempts", json=sbody, headers=S).json()
    a2 = c.post("/api/attempts", json=sbody, headers=S).json()
    assert a1["id"] == a2["id"] and a1["status"] == "submitted"
    # Đồng bộ quá muộn thì cần xem lại
    late = {**sbody, "client_id": "tap-2", "finished_at": (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()}
    assert c.post("/api/attempts", json=late, headers=S).json()["status"] == "flagged"

    # Sinh viên khiếu nại lượt tập a1 (điện thoại đếm 3 lần đúng) bằng video. Máy chủ chấm lại.
    assert video(c, S, exercise="squat").status_code == 400  # phải gắn với một lượt tập
    assert video(c, login(c, "sv92"), exercise="squat", attempt_id=a1["id"]).status_code == 403
    bad = c.post("/api/videos", files={"file": ("x.exe", io.BytesIO(b"1"), "application/octet-stream")},
                 data={"exercise": "squat", "attempt_id": str(a1["id"])}, headers=S)
    assert bad.status_code == 400
    j = video(c, S, exercise="squat", attempt_id=a1["id"]).json()
    assert j["status"] == "queued" and j["student_id"] == roster["sv91"]

    set_backend(FakeBackend(CASE["squat_ok"]))
    with SessionLocal() as db:
        assert run_one(db) is True and run_one(db) is False
    d = c.get(f"/api/videos/{j['id']}", headers=S).json()
    assert d["status"] == "done", d["error"]
    assert d["result"]["reps"] == 3 and d["result"]["compare"]["mismatch"] is False
    assert d["video_url"] and c.get(d["video_url"]).status_code == 200
    assert c.get(f"/api/videos/{j['id']}/file?t=sai").status_code == 401

    # Video của sinh viên khác: lệch nhiều so với điện thoại thì lượt tập bị gắn cờ
    a3 = c.post("/api/attempts", json={**sbody, "client_id": "tap-3", "finished_at": None}, headers=S).json()
    # lượt luyện tập tự do không thuộc lớp nào: giảng viên không gửi được, quản trị thì được
    assert video(c, T, exercise="squat", attempt_id=a3["id"]).status_code == 403
    j2 = video(c, A, exercise="squat", attempt_id=a3["id"]).json()
    set_backend(FakeBackend(CASE["squat_shallow_lean"]))
    with SessionLocal() as db:
        run_one(db)
    d2 = c.get(f"/api/videos/{j2['id']}", headers=A).json()
    assert d2["result"]["compare"]["mismatch"] is True
    att = c.get(f"/api/attempts/{a3['id']}", headers=S).json()
    assert att["status"] == "flagged" and any(f["code"] == "server_mismatch" for f in att["flags"])

    # Giảng viên khác lớp không xem được
    c.post("/api/users", json={"username": "gv10", "full_name": "GV khác", "role": "teacher", "password": PW}, headers=A)
    assert c.get(f"/api/videos/{j2['id']}", headers=login(c, "gv10")).status_code == 404

    # Video hỏng: báo lỗi, không làm dừng hàng đợi
    class Broken:
        name = "broken"
        def frames(self, path):
            raise ValueError("Không mở được video")
    j3 = video(c, E, exercise="squat", purpose="label").json()
    set_backend(Broken())
    with SessionLocal() as db:
        run_one(db)
    assert c.get(f"/api/videos/{j3['id']}", headers=E).json()["status"] == "failed"


def test_labels_and_calibration(c):
    E = login(c, "cg09")
    # Hai video để gán nhãn: một squat sâu (góc gối ~83°), một squat nông (~124°)
    ids = []
    for case in ("squat_ok", "squat_shallow_lean"):
        j = video(c, E, exercise="squat", purpose="label").json()
        set_backend(FakeBackend(CASE[case], repeat=2))
        with SessionLocal() as db:
            run_one(db)
        d = c.get(f"/api/videos/{j['id']}", headers=E).json()
        assert d["status"] == "done", d["error"]
        ids.append((j["id"], len(d["result"]["rep_log"])))
    assert ids[0][1] >= 3 and ids[1][1] >= 3

    # Chưa đủ nhãn: không đề xuất
    cal = c.get("/api/criteria/squat/calibrate", headers=E).json()
    assert all(f["suggested"] is None for f in cal["faults"])

    # Chuyên gia: squat sâu là đúng, squat nông là lỗi "depth"
    for (jid, n), is_bad in zip(ids, (False, True)):
        labels = [{"rep_index": i, "counted_ok": True, "faults": {"depth": is_bad}} for i in range(n)]
        r = c.put(f"/api/videos/{jid}/labels", json={"labels": labels}, headers=E)
        assert r.status_code == 200 and len(r.json()["labels"]) == n
    # Gán lại không tạo bản trùng
    c.put(f"/api/videos/{ids[0][0]}/labels", json={"labels": [{"rep_index": 0, "faults": {"depth": False}}]}, headers=E)
    assert c.put(f"/api/videos/{ids[0][0]}/labels", json={"labels": [{"rep_index": 99, "faults": {}}]}, headers=E).status_code == 400

    cal = c.get("/api/criteria/squat/calibrate", headers=E).json()
    depth = next(f for f in cal["faults"] if f["key"] == "depth")
    assert depth["n_pos"] == ids[1][1] and depth["n_neg"] == ids[0][1]
    assert 83 < depth["suggested"] < 124.5 and depth["acc_suggested"] == 1.0
    assert cal["labelled_reps"] == ids[0][1] + ids[1][1]
    # Sinh viên không gọi được
    assert c.get("/api/criteria/squat/calibrate", headers=login(c, "sv91")).status_code == 403
