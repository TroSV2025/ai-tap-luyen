"""Lưu và so khớp vector khuôn mặt (face-api, 128 số). Vector được mã hoá bằng Fernet."""
from __future__ import annotations

import math
import struct

from cryptography.fernet import Fernet

from .config import settings

DIM = 128


def _f() -> Fernet:
    return Fernet(settings.fernet_key())


def encrypt_vectors(vectors: list[list[float]]) -> bytes:
    raw = b"".join(struct.pack(f"<{DIM}f", *v) for v in vectors)
    return _f().encrypt(raw)


def decrypt_vectors(blob: bytes) -> list[list[float]]:
    raw = _f().decrypt(blob)
    size = DIM * 4
    return [list(struct.unpack(f"<{DIM}f", raw[i:i + size])) for i in range(0, len(raw), size)]


def distance(a: list[float], b: list[float]) -> float:
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def mean_vector(vectors: list[list[float]]) -> list[float]:
    return [sum(col) / len(vectors) for col in zip(*vectors)]


def match(stored: list[list[float]], probe: list[float]) -> tuple[bool, float]:
    """So với vector trung bình và vector gần nhất; lấy khoảng cách nhỏ hơn."""
    d = min(distance(mean_vector(stored), probe), min(distance(v, probe) for v in stored))
    return d < settings.face_threshold, round(d, 3)


def valid_vector(v: list[float]) -> bool:
    return len(v) == DIM and all(isinstance(x, (int, float)) and math.isfinite(x) and abs(x) < 10 for x in v)
