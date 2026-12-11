"""Bộ đếm và chấm theo tiêu chí, bản Python của frontend/src/engine (measures.ts + engine.ts).

Máy chủ dùng bộ này khi chấm lại video bằng mô hình tư thế nặng hơn. Hai bản phải cho cùng
kết quả trên cùng khung xương: tests/test_engine_parity.py so với dữ liệu do bản TypeScript tạo.
Toạ độ là điểm ảnh, mỗi điểm là (x, y, v) với v là độ tin cậy.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

J = {
    "nose": (0, 0), "ear": (7, 8), "shoulder": (11, 12), "elbow": (13, 14), "wrist": (15, 16),
    "hip": (23, 24), "knee": (25, 26), "ankle": (27, 28), "foot": (31, 32),
}


def _deg(r: float) -> float:
    return r * 180 / math.pi


def angle(a, b, c) -> float:
    v1 = (a[0] - b[0], a[1] - b[1])
    v2 = (c[0] - b[0], c[1] - b[1])
    d = math.hypot(*v1) * math.hypot(*v2) or 1
    return _deg(math.acos(max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / d))))


def _v(p) -> float:
    return p[2] if len(p) > 2 and p[2] is not None else 1.0


def best_side(P, joints) -> int:
    return 0 if sum(_v(P[J[j][0]]) for j in joints) >= sum(_v(P[J[j][1]]) for j in joints) else 1


def pt(P, j: str, side: int):
    return P[J[j][side]]


def joint_angle(P, joints, side: str) -> float:
    def at(s):
        return angle(pt(P, joints[0], s), pt(P, joints[1], s), pt(P, joints[2], s))
    if side == "min":
        ok = [s for s in (0, 1) if all(_v(pt(P, j, s)) >= 0.5 for j in joints)]
        if ok:
            return min(at(s) for s in ok)
    return at(best_side(P, joints))


def torso_lean(P) -> float:
    s = best_side(P, ["shoulder", "hip"])
    sh, h = pt(P, "shoulder", s), pt(P, "hip", s)
    return _deg(math.atan2(abs(sh[0] - h[0]), max(1, h[1] - sh[1])))


def hip_offset(P) -> float:
    s = best_side(P, ["shoulder", "hip", "ankle"])
    sh, h, a = pt(P, "shoulder", s), pt(P, "hip", s), pt(P, "ankle", s)
    length = math.hypot(a[0] - sh[0], a[1] - sh[1]) or 1
    dx = (a[0] - sh[0]) or 1e-6
    y_line = sh[1] + (a[1] - sh[1]) * (h[0] - sh[0]) / dx
    return (h[1] - y_line) / length


def body_tilt(P) -> float:
    s = best_side(P, ["shoulder", "ankle"])
    sh, a = pt(P, "shoulder", s), pt(P, "ankle", s)
    return _deg(math.atan2(abs(sh[1] - a[1]), abs(sh[0] - a[0]) + 1))


def is_frontal(P) -> bool:
    sh_w = abs(P[11][0] - P[12][0])
    torso = abs((P[11][1] + P[12][1]) / 2 - (P[23][1] + P[24][1]) / 2) or 1
    return sh_w > 0.45 * torso


def knee_ankle_ratio(P) -> float:
    return abs(P[25][0] - P[26][0]) / (abs(P[27][0] - P[28][0]) or 1)


def wrist_ear(P) -> float:
    s = best_side(P, ["wrist", "ear", "shoulder", "hip"])
    w, e, sh, h = pt(P, "wrist", s), pt(P, "ear", s), pt(P, "shoulder", s), pt(P, "hip", s)
    return math.hypot(w[0] - e[0], w[1] - e[1]) / (math.hypot(sh[0] - h[0], sh[1] - h[1]) or 1)


def measure(name: str, P, metric: float) -> float:
    return {
        "metric": lambda: metric,
        "torso_lean": lambda: torso_lean(P),
        "hip_offset": lambda: hip_offset(P),
        "knee_ankle_ratio": lambda: knee_ankle_ratio(P),
        "wrist_ear": lambda: wrist_ear(P),
    }.get(name, lambda: math.nan)()


def needed_joints(cfg: dict) -> list[int]:
    out: set[int] = set()

    def add(j):
        out.update(J[j])
    for j in (cfg.get("metric") or {}).get("joints", []):
        add(j)
    for f in cfg.get("faults", []):
        m = f["measure"]
        if m == "torso_lean":
            add("shoulder"); add("hip")
        if m == "hip_offset":
            add("shoulder"); add("hip"); add("ankle")
        if m == "knee_ankle_ratio":
            add("knee"); add("ankle")
        if m == "wrist_ear":
            add("wrist"); add("shoulder"); add("hip")
    return sorted(out)


_PAIR = {}
for _l, _r in J.values():
    _PAIR[_l] = _r
    _PAIR.setdefault(_r, _l)


def visible_enough(P, idx, minimum: float = 0.5) -> bool:
    return all(max(_v(P[i]), _v(P[_PAIR.get(i, i)])) >= minimum for i in idx)


def _cmp(v: float, op: str, x: float) -> bool:
    return v > x if op == ">" else v < x


def _js_round(x: float) -> int:
    """Math.round của JavaScript (làm tròn .5 lên)."""
    return math.floor(x + 0.5)


def _fixed2(x: float) -> float:
    return float(f"{x:.2f}")


class RepEngine:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.phase = "rest"
        self.last_rest = 0.0
        self.start = 0.0
        self.agg: dict[str, float] = {}
        self.frontal_votes = 0
        self.frames = 0
        self.min_m = 180.0
        self.need = needed_joints(cfg)

    def step(self, P, t: float) -> dict:
        c = self.cfg
        if not visible_enough(P, self.need):
            return {"state": "not_visible"}
        if c.get("require_horizontal") and body_tilt(P) > 50:
            return {"state": "wrong_position"}
        m = joint_angle(P, c["metric"]["joints"], c["metric"]["side"])
        if self.phase == "rest":
            if m > c.get("rest_above", 160):
                self.last_rest = t
            if m < c["active_below"]:
                self.phase = "active"
                self.start = self.last_rest or t
                self.agg, self.frontal_votes, self.frames, self.min_m = {}, 0, 0, m
            else:
                return {"state": "rest"}
        self.frames += 1
        self.min_m = min(self.min_m, m)
        if is_frontal(P):
            self.frontal_votes += 1
        for f in c["faults"]:
            v = measure(f["measure"], P, m)
            if not math.isfinite(v):
                continue
            prev = self.agg.get(f["key"])
            self.agg[f["key"]] = v if prev is None else (min(prev, v) if f.get("agg") == "min" else max(prev, v))
        if m > c["rest_above"]:
            self.phase = "rest"
            self.last_rest = t
            frontal = self.frontal_votes > self.frames / 2
            faults = [f["key"] for f in c["faults"]
                      if f["key"] in self.agg and (not f.get("frontal_only") or frontal)
                      and _cmp(self.agg[f["key"]], f["op"], f["value"])]
            rep = {"t": self.start, "dur": _fixed2(t - self.start), "faults": faults,
                   "min": _js_round(self.min_m), "m": {k: _js_round(v * 1000) / 1000 for k, v in self.agg.items()}}
            return {"state": "rest", "rep": rep}
        return {"state": "active"}


@dataclass
class _Seg:
    t: float
    dur: float
    ok: bool
    fault: str | None


class HoldEngine:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.segments: list[_Seg] = []
        self.cur: _Seg | None = None
        self.fault_since: float | None = None
        self.fault_key: str | None = None
        self.need = needed_joints(cfg)

    def _push(self, t, ok, fault):
        if self.cur and self.cur.ok == ok and self.cur.fault == fault:
            return
        self.close(t)
        self.cur = _Seg(t, 0, ok, fault)

    def close(self, t):
        if self.cur:
            self.cur.dur = _fixed2(t - self.cur.t)
            if self.cur.dur > 0.05:
                self.segments.append(self.cur)
            self.cur = None

    def held_ok(self, t) -> float:
        return sum(s.dur for s in self.segments if s.ok) + (t - self.cur.t if self.cur and self.cur.ok else 0)

    def step(self, P, t: float) -> dict:
        c = self.cfg
        if not visible_enough(P, self.need) or (c.get("require_horizontal") and body_tilt(P) > 50):
            self.close(t)
            self.fault_since = None
            return {"state": "not_visible"}
        bad = next((f for f in c["faults"] if _cmp(measure(f["measure"], P, math.nan), f["op"], f["value"])), None)
        if not bad:
            self.fault_since = self.fault_key = None
            self._push(t, True, None)
            return {"state": "hold_ok"}
        if self.fault_key != bad["key"]:
            self.fault_key, self.fault_since = bad["key"], t
        if t - (self.fault_since if self.fault_since is not None else t) < c.get("grace_sec", 1):
            self._push(t, True, None)
            return {"state": "hold_ok"}
        self._push(t, False, bad["key"])
        return {"state": "hold_fault", "fault": bad["key"]}

    def segment_dicts(self):
        return [{"t": s.t, "dur": s.dur, "ok": s.ok, "fault": s.fault} for s in self.segments]


def make_engine(cfg: dict):
    return HoldEngine(cfg) if cfg.get("type") == "hold" else RepEngine(cfg)


ACTIVE_GAP = 4.0


@dataclass
class Analysis:
    duration_sec: float = 0.0
    active_sec: float = 0.0
    rep_log: list = field(default_factory=list)
    events: list = field(default_factory=list)


def analyse(cfg: dict, frames: list[tuple[float, list | None, int]]) -> Analysis:
    """Chạy bộ đếm trên cả đoạn video, không dừng ở mục tiêu (để so với kết quả trên điện thoại).

    frames: danh sách (thời điểm giây, khung xương hoặc None, số người thấy trong khung).
    Sự kiện rời khung và nhiều người tính giống session.ts.
    """
    eng = make_engine(cfg)
    out = Analysis()
    last_t, last_rep_end = 0.0, -1e9
    gone = multi = None
    for t, P, people in frames:
        dt = t - last_t
        last_t = t
        if people > 1:
            multi = t if multi is None else multi
        elif multi is not None:
            if t - multi > 1:
                out.events.append({"type": "multi_person", "t": round(multi, 1), "dur": round(t - multi, 1)})
            multi = None
        if P is None:
            gone = t if gone is None else gone
            if isinstance(eng, HoldEngine):
                eng.close(t)
            continue
        if gone is not None:
            if t - gone > 1:
                out.events.append({"type": "left_frame", "t": round(gone, 1), "dur": round(t - gone, 1)})
            gone = None
        r = eng.step(P, t)
        if r.get("rep"):
            out.rep_log.append(r["rep"])
            last_rep_end = t
        if t - last_rep_end < ACTIVE_GAP:
            out.active_sec += dt
    out.duration_sec = round(last_t, 1)
    if isinstance(eng, HoldEngine):
        eng.close(last_t)
        out.rep_log = eng.segment_dicts()
        out.active_sec = sum(s["dur"] for s in out.rep_log if s["ok"])
    out.active_sec = round(out.active_sec, 1)
    return out
