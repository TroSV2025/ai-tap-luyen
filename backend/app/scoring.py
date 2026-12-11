"""Tính lại điểm và gắn cờ ở máy chủ, từ nhật ký từng lần mà thiết bị gửi lên.

Thiết bị tự nhận dạng tư thế và quyết định một lần có hợp lệ, có lỗi gì. Máy chủ không tin
điểm thiết bị tự tính: nó lấy danh sách lỗi của từng lần, áp trọng số theo đúng phiên bản tiêu
chí, rồi tính điểm. Các dấu hiệu bất thường được gắn cờ để giảng viên xem lại, không tự đánh trượt.
"""
from __future__ import annotations

import statistics
from dataclasses import dataclass, field

COMPLETION_WEIGHT = 0.6
QUALITY_WEIGHT = 0.4

FLAG_TEXT = {
    "too_fast": "Tốc độ vượt giới hạn sinh lý",
    "robotic": "Nhịp động tác đều một cách máy móc",
    "multi_person": "Có người thứ hai trong khung khi đang tính",
    "left_frame": "Người tập rời khung hình quá 3 giây",
    "low_confidence": "Độ tin cậy điểm khớp thấp kéo dài",
    "no_face": "Chưa xác thực khuôn mặt",
    "face_mismatch": "Khuôn mặt không khớp hồ sơ",
    "face_gap": "Khoảng trống giữa các lần xác thực khuôn mặt quá dài",
    "inconsistent": "Dữ liệu lượt tập không nhất quán",
    "offline_sync": "Tập khi không có mạng, đồng bộ sau",
    "offline_late": "Đồng bộ quá muộn sau khi tập",
    "server_mismatch": "Máy chủ chấm lại video cho kết quả khác",
}

# Cờ chỉ để biết, không tự chuyển lượt tập sang "cần xem lại"
INFO_FLAGS = {"offline_sync"}


def needs_review(flags: list) -> bool:
    return any(f["code"] not in INFO_FLAGS for f in flags)


@dataclass
class Result:
    reps: int = 0
    quality: float = 0.0
    completion: float = 0.0
    score: float = 0.0
    active_sec: float = 0.0
    faults: dict = field(default_factory=dict)
    flags: list = field(default_factory=list)


def _flag(flags: list, code: str, detail: str = "") -> None:
    if not any(f["code"] == code for f in flags):
        flags.append({"code": code, "text": FLAG_TEXT[code], "detail": detail})


def score_attempt(config: dict, goal_type: str, goal_value: int, duration_sec: float, active_sec: float,
                  rep_log: list, events: list) -> Result:
    r = Result()
    penalties = {f["key"]: float(f.get("penalty", 0)) for f in config.get("faults", [])}
    goal_value = max(1, int(goal_value))

    if config.get("type") == "hold":
        held = sum(float(s.get("dur", 0)) for s in rep_log if s.get("ok"))
        total = sum(float(s.get("dur", 0)) for s in rep_log)
        for s in rep_log:
            if not s.get("ok") and s.get("fault"):
                r.faults[s["fault"]] = r.faults.get(s["fault"], 0) + 1
        r.active_sec = held
        r.quality = 100.0 * held / total if total > 0 else 0.0
        r.completion = min(1.0, held / goal_value)
        if total > duration_sec * 1.1 + 1:
            _flag(r.flags, "inconsistent", f"tổng thời gian giữ {total:.0f}s > thời lượng {duration_sec:.0f}s")
    else:
        scores, durs = [], []
        for rep in rep_log:
            fs = [f for f in rep.get("faults", []) if f in penalties]
            for f in fs:
                r.faults[f] = r.faults.get(f, 0) + 1
            scores.append(max(0.0, 100.0 - sum(penalties[f] for f in fs)))
            durs.append(float(rep.get("dur", 0)))
        r.reps = len(rep_log)
        r.quality = statistics.fmean(scores) if scores else 0.0
        r.active_sec = min(float(active_sec), float(duration_sec)) if duration_sec else float(active_sec)
        r.completion = min(1.0, r.reps / goal_value) if goal_type == "reps" else min(1.0, r.active_sec / goal_value)
        min_rep = float(config.get("min_rep_sec", 0.6))
        fast = [d for d in durs if 0 < d < min_rep]
        if fast:
            _flag(r.flags, "too_fast", f"{len(fast)} lần nhanh hơn {min_rep}s")
        if len(durs) >= 8:
            mean = statistics.fmean(durs)
            if mean > 0 and statistics.pstdev(durs) / mean < 0.04:
                _flag(r.flags, "robotic", f"độ lệch nhịp {statistics.pstdev(durs) / mean:.1%}")
        if sum(durs) > duration_sec * 1.1 + 1:
            _flag(r.flags, "inconsistent", f"tổng thời gian các lần {sum(durs):.0f}s > thời lượng {duration_sec:.0f}s")

    for ev in events:
        kind = ev.get("type")
        if kind == "multi_person":
            _flag(r.flags, "multi_person", f"lúc {ev.get('t', 0):.0f}s")
        elif kind == "left_frame" and float(ev.get("dur", 0)) > 3:
            _flag(r.flags, "left_frame", f"{ev.get('dur', 0):.0f}s lúc {ev.get('t', 0):.0f}s")
        elif kind == "low_confidence" and float(ev.get("dur", 0)) > 5:
            _flag(r.flags, "low_confidence", f"{ev.get('dur', 0):.0f}s")

    r.score = round(100 * COMPLETION_WEIGHT * r.completion + QUALITY_WEIGHT * r.quality, 1)
    r.quality = round(r.quality, 1)
    r.completion = round(r.completion, 3)
    return r
