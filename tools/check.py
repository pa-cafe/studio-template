import hashlib
import json
import subprocess

import cv2 as cv
import numpy as np

from .narration import samples, srt


def file_id(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def alignment(ref, mix, start, end, rate, fps):
    a, b = round(start * rate), round(end * rate)
    if a < 0 or b > len(ref) or b <= a:
        raise ValueError("Cue outside voice track")
    window = rate // 3
    clip = ref[a:b]
    if np.linalg.norm(clip) < 1e-4:
        raise ValueError("Silent reference cue")
    area = mix[max(0, a - window) : min(b + window, len(mix))]
    if len(area) < len(clip):
        raise ValueError("Truncated audio")
    corr = cv.matchTemplate(area[None, :], clip[None, :], cv.TM_CCORR_NORMED)[0]
    offset = int(corr.argmax()) - min(a, window)
    score = float(corr.max())
    if abs(offset) * fps > rate or score < 0.65:
        raise ValueError(f"Voice mismatch at {start}s: {offset} samples, correlation {score:.3f}")
    return {"offsetMs": round(1000 * offset / rate, 3), "correlation": round(score, 4)}


def audit_audio(folder, video, fps):
    cues = json.loads((folder / "cues.json").read_text())
    if not cues or (folder / "captions.srt").read_text() != srt(cues):
        raise ValueError("Empty or stale SRT")
    rate = 16000
    ref = samples(folder / "voice.wav", rate)
    mix = samples(video, rate)
    if abs(len(mix) - len(ref)) * fps > rate:
        raise ValueError("Audio length mismatch")
    return [
        {"start": a, "end": b, "text": text, **alignment(ref, mix, a, b, rate, fps)}
        for a, b, text in cues
    ]


def same_audio(first, second):
    def track(path):
        return (
            subprocess.check_output(
                [
                    "ffmpeg",
                    "-v",
                    "error",
                    "-i",
                    str(path),
                    "-map",
                    "0:a:0",
                    "-c:a",
                    "copy",
                    "-f",
                    "hash",
                    "-hash",
                    "sha256",
                    "-",
                ],
                text=True,
            )
            .strip()
            .split("=")[1]
        )

    checksum = track(first)
    if checksum != track(second):
        raise ValueError("Encoded audio tracks differ")
    return checksum
