"""Đề xuất ngưỡng lỗi mới từ các lần tập đã được chuyên gia gán nhãn.

Với mỗi lỗi: lấy giá trị đo của từng lần (ví dụ góc gối thấp nhất) và nhãn có/không có lỗi,
rồi tìm ngưỡng phân tách hai nhóm tốt nhất (độ chính xác cân bằng). Kết quả chỉ là đề xuất:
chuyên gia xem, áp vào bản nháp, thử, rồi mới phát hành.
"""
from __future__ import annotations

MIN_EACH = 3  # cần ít nhất 3 lần có lỗi và 3 lần không lỗi


def _balanced(values: list[tuple[float, bool]], op: str, thr: float) -> float:
    pos = [v for v, y in values if y]
    neg = [v for v, y in values if not y]
    hit = (lambda v: v > thr) if op == ">" else (lambda v: v < thr)
    tpr = sum(hit(v) for v in pos) / len(pos)
    tnr = sum(not hit(v) for v in neg) / len(neg)
    return (tpr + tnr) / 2


def _nice(x: float, ref: float) -> float:
    return round(x, 1) if abs(ref) >= 5 else round(x, 3)


def suggest(config: dict, labels: list[dict]) -> dict:
    """labels: [{"counted_ok": bool, "faults": {key: bool}, "measures": {key: value}}]"""
    out = []
    for f in config.get("faults", []):
        k = f["key"]
        vals = [(float(lb["measures"][k]), bool(lb["faults"][k])) for lb in labels
                if lb.get("counted_ok", True) and k in lb.get("faults", {}) and k in lb.get("measures", {})]
        n_pos = sum(1 for _, y in vals if y)
        n_neg = len(vals) - n_pos
        row = {"key": k, "label": f["label"], "op": f["op"], "current": f["value"], "n_pos": n_pos, "n_neg": n_neg,
               "suggested": None, "acc_current": None, "acc_suggested": None}
        if n_pos >= MIN_EACH and n_neg >= MIN_EACH:
            xs = sorted({v for v, _ in vals})
            cands = [(a + b) / 2 for a, b in zip(xs, xs[1:])] or xs
            cur = float(f["value"])
            best = max(cands, key=lambda c: (_balanced(vals, f["op"], c), -abs(c - cur)))
            row["acc_current"] = round(_balanced(vals, f["op"], cur), 3)
            row["acc_suggested"] = round(_balanced(vals, f["op"], best), 3)
            row["suggested"] = _nice(best, cur)
        out.append(row)
    miscounted = sum(1 for lb in labels if not lb.get("counted_ok", True))
    return {"faults": out, "labelled_reps": len(labels), "miscounted": miscounted, "min_each": MIN_EACH}
