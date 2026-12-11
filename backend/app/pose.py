"""Nhận dạng tư thế trên máy chủ, cho video gửi lên để chấm lại.

Mặc định dùng MediaPipe Pose Landmarker bản "heavy" (chính xác hơn bản "lite" chạy trên điện thoại).
Có thể thay bằng mô hình khác (ví dụ RTMPose) bằng cách viết một lớp có cùng hàm frames().
Thư viện mediapipe và opencv chỉ cần cho tiến trình xử lý video (requirements-worker.txt).
"""
from __future__ import annotations

import logging
import urllib.request
from pathlib import Path
from typing import Iterator, Protocol

from .config import settings

log = logging.getLogger("pose")
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_{v}/float16/latest/pose_landmarker_{v}.task"
MAX_FPS = 15  # đủ cho đếm và chấm, giảm thời gian xử lý

Frame = tuple[float, list | None, int]  # (giây, khung xương của người tập hoặc None, số người trong khung)


class PoseBackend(Protocol):
    name: str

    def frames(self, path: Path) -> Iterator[Frame]: ...


def model_path(variant: str) -> Path:
    p = settings.model_dir / f"pose_landmarker_{variant}.task"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        log.info("Tải mô hình tư thế %s", variant)
        tmp = p.with_suffix(".part")
        urllib.request.urlretrieve(MODEL_URL.format(v=variant), tmp)
        tmp.rename(p)
    return p


def _area(lms) -> float:
    xs = [p.x for p in lms]
    ys = [p.y for p in lms]
    return (max(xs) - min(xs)) * (max(ys) - min(ys))


class MediaPipeBackend:
    def __init__(self, variant: str | None = None):
        self.variant = variant or settings.pose_model
        self.name = f"mediapipe-pose-{self.variant}"

    def frames(self, path: Path) -> Iterator[Frame]:
        import cv2  # noqa: PLC0415 (chỉ cần ở tiến trình xử lý)
        import mediapipe as mp  # noqa: PLC0415
        from mediapipe.tasks.python import BaseOptions, vision  # noqa: PLC0415

        opts = vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(model_path(self.variant))),
            running_mode=vision.RunningMode.VIDEO, num_poses=3,
            min_pose_detection_confidence=0.5, min_tracking_confidence=0.5)
        cap = cv2.VideoCapture(str(path))
        if not cap.isOpened():
            raise ValueError("Không mở được video (định dạng không hỗ trợ hoặc tệp hỏng)")
        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        step = max(1, round(fps / MAX_FPS))
        try:
            with vision.PoseLandmarker.create_from_options(opts) as lm:
                i = 0
                while True:
                    ok, frame = cap.read()
                    if not ok:
                        break
                    if i % step == 0:
                        t = i / fps
                        h, w = frame.shape[:2]
                        img = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
                        res = lm.detect_for_video(img, int(t * 1000))
                        people = res.pose_landmarks or []
                        if people:
                            # Người tập = người lớn nhất trong khung (video chấm lại quay một người)
                            main = max(people, key=_area)
                            P = [[p.x * w, p.y * h, p.visibility if p.visibility is not None else 1.0] for p in main]
                            yield round(t, 3), P, len(people)
                        else:
                            yield round(t, 3), None, 0
                    i += 1
        finally:
            cap.release()


_backend: PoseBackend | None = None


def get_backend() -> PoseBackend:
    global _backend
    if _backend is None:
        _backend = MediaPipeBackend()
    return _backend


def set_backend(b: PoseBackend | None) -> None:
    """Dùng trong kiểm thử để thay mô hình thật bằng khung xương mô phỏng."""
    global _backend
    _backend = b
