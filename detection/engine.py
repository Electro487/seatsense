"""Model wrappers.

Engine.persons(frame) -> list[Person]   (pose model: box + 17 keypoints)

Accepts an optional region of interest (x1, y1, x2, y2 in pixels). The frame is
cropped to it before inference, which gives small back-row people more pixels and
makes inference faster. All returned coordinates are full-frame pixels.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]

# COCO keypoint indices used by the pipeline.
KP_NOSE, KP_LEYE, KP_REYE, KP_LEAR, KP_REAR = 0, 1, 2, 3, 4
KP_LSHOULDER, KP_RSHOULDER = 5, 6
KP_LHIP, KP_RHIP, KP_LKNEE, KP_RKNEE, KP_LANKLE, KP_RANKLE = 11, 12, 13, 14, 15, 16


@dataclass
class Person:
    box: np.ndarray                 # x1, y1, x2, y2 (full-frame px)
    conf: float
    kpts: np.ndarray | None = None  # (17, 3): x, y, confidence. None for box-only models
    extra: dict = field(default_factory=dict)

    def to_dict(self):
        d = {"box": [round(float(v), 1) for v in self.box], "conf": round(float(self.conf), 3)}
        if self.kpts is not None:
            d["kpts"] = [[round(float(x), 1), round(float(y), 1), round(float(c), 2)] for x, y, c in self.kpts]
        d.update(self.extra)
        return d


def resolve_weights(name: str) -> str:
    """Weights live in <repo>/models. Bare names are downloaded there on first use."""
    p = Path(name)
    if p.is_absolute() or p.exists():
        return str(p)
    if (ROOT / p).exists():
        return str(ROOT / p)
    if len(p.parts) == 1:
        (ROOT / "models").mkdir(exist_ok=True)
        return str(ROOT / "models" / p.name)
    return str(ROOT / p)


def default_device():
    import torch

    return 0 if torch.cuda.is_available() else "cpu"


def clip_roi(roi, w, h):
    if roi is None:
        return None
    x1, y1, x2, y2 = roi
    x1 = int(max(0, min(w - 2, round(x1))))
    y1 = int(max(0, min(h - 2, round(y1))))
    x2 = int(max(x1 + 2, min(w, round(x2))))
    y2 = int(max(y1 + 2, min(h, round(y2))))
    if x1 == 0 and y1 == 0 and x2 == w and y2 == h:
        return None
    return x1, y1, x2, y2


class Engine:
    """Loads the models once and runs them on frames."""

    def __init__(
        self,
        person_model: str = "yolo26l-pose.pt",
        person_imgsz: int = 1280,
        person_conf: float = 0.20,
        person_model_cpu: str | None = None,
        device=None,
        half: bool | None = None,
        iou: float = 0.6,
    ):
        from ultralytics import YOLO

        self.device = default_device() if device is None else device
        self.half = (self.device != "cpu") if half is None else half
        self.iou = iou
        self.person_imgsz, self.person_conf = int(person_imgsz), float(person_conf)

        # FP16 on the GPU. Newer ultralytics calls this "quantize=16", older "half=True".
        self._precision = {}
        if self.half:
            from ultralytics.cfg import DEFAULT_CFG_DICT

            self._precision = {"quantize": 16} if "quantize" in DEFAULT_CFG_DICT else {"half": True}

        if self.device == "cpu" and person_model_cpu and person_model_cpu != person_model:
            print(f"[engine] no GPU: using the smaller model {person_model_cpu} instead of {person_model}")
            person_model = person_model_cpu
        self.person_model = person_model
        self.person_net = YOLO(resolve_weights(person_model))
        self.is_pose = self.person_net.task == "pose"
        self.last_ms = {"persons": 0.0}

    # ------------------------------------------------------------------ helpers
    def _run(self, net, frame, roi, imgsz, conf, classes=None):
        h, w = frame.shape[:2]
        roi = clip_roi(roi, w, h)
        crop = frame if roi is None else frame[roi[1]:roi[3], roi[0]:roi[2]]
        res = net.predict(
            crop, imgsz=imgsz, conf=conf, iou=self.iou, device=self.device,
            classes=classes, verbose=False, **self._precision,
        )[0]
        off = np.array([0.0, 0.0] if roi is None else [roi[0], roi[1]], dtype=np.float32)
        return res, off

    # ------------------------------------------------------------------ people
    def persons(self, frame, roi=None) -> list[Person]:
        t0 = time.perf_counter()
        classes = None if self.is_pose else [0]
        res, off = self._run(self.person_net, frame, roi, self.person_imgsz, self.person_conf, classes)
        out = []
        if res.boxes is not None and len(res.boxes):
            boxes = res.boxes.xyxy.float().cpu().numpy()
            confs = res.boxes.conf.float().cpu().numpy()
            kpts = None
            if self.is_pose and res.keypoints is not None:
                kpts = res.keypoints.data.float().cpu().numpy().copy()
                kpts[:, :, 0] += off[0]
                kpts[:, :, 1] += off[1]
            boxes[:, [0, 2]] += off[0]
            boxes[:, [1, 3]] += off[1]
            for i in range(len(boxes)):
                out.append(Person(boxes[i], float(confs[i]), None if kpts is None else kpts[i]))
        self.last_ms["persons"] = (time.perf_counter() - t0) * 1000
        return out
