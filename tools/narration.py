import json
import subprocess
import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .footage import file_id

RATE = 48000


def samples(path, rate=RATE):
    raw = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(rate),
            "-f",
            "f32le",
            "-",
        ]
    )
    return np.frombuffer(raw, "<f4")


def wav(path, data):
    with wave.open(str(path), "wb") as f:
        f.setparams((1 if data.ndim == 1 else data.shape[1], 2, RATE, 0, "NONE", ""))
        f.writeframes((np.clip(data, -1, 1) * 32767).astype("<i2").tobytes())


def stamp(seconds):
    h, rest = divmod(round(seconds * 1000), 3600000)
    m, rest = divmod(rest, 60000)
    s, ms = divmod(rest, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def cue_frame(seconds, fps):
    return (round(seconds * 1000) * fps + 500) // 1000


def srt(cues):
    return "".join(
        f"{i}\n{stamp(a)} --> {stamp(b)}\n{text}\n\n" for i, (a, b, text) in enumerate(cues, 1)
    )


@dataclass(frozen=True)
class Take:
    at: float
    source: Path
    lines: list
    in_point: float = 0
    out_point: float | None = None

    def cues(self):
        for a, b, text in self.lines:
            if a < self.in_point or (self.out_point is not None and b > self.out_point):
                raise ValueError(f"Cue outside edit: {text}")
            yield round(self.at + a - self.in_point, 3), round(self.at + b - self.in_point, 3), text


def assemble(takes, duration, output):
    voice = np.zeros(round(duration * RATE), dtype=np.float32)
    cues = []
    sources = []
    end = 0
    for take in takes:
        path = take.source
        if path.resolve() == (output / "voice.wav").resolve():
            raise ValueError("Keep the source recording outside the assembly target")
        offset = round(take.at * RATE)
        digest = file_id(path)
        src = samples(path)
        if digest != file_id(path):
            raise ValueError("Recording changed during assembly")
        first = round(take.in_point * RATE)
        last = round(take.out_point * RATE) if take.out_point is not None else len(src)
        if first < 0 or first >= last or last > len(src):
            raise ValueError(f"Invalid source range: {path}")
        sources.append(dict(sha256=digest, at=offset, first=first, end=last))
        clip = src[first:last].copy()
        ramp = np.linspace(0, 1, min(240, len(clip) // 2), dtype=np.float32)
        if len(ramp) and first:
            clip[: len(ramp)] *= ramp
        if len(ramp) and last < len(src):
            clip[-len(ramp) :] *= ramp[::-1]
        if offset < end or offset + len(clip) > len(voice):
            raise ValueError(f"Overlapping or truncated recording: {path}")
        end = offset + len(clip)
        voice[offset:end] = clip
        if not take.lines:
            raise ValueError(f"Missing cues: {path}")
        for left, right, text in take.cues():
            if (
                not text.strip()
                or left < 0
                or left >= right
                or right > duration
                or (cues and left < cues[-1][1])
                or left >= end / RATE
            ):
                raise ValueError(f"Invalid cue: {text}")
            cues.append((left, right, text))
    if not cues:
        raise ValueError("No narration")
    wav(output / "voice.wav", voice)
    (output / "captions.srt").write_text(srt(cues), encoding="utf8")
    (output / "cues.json").write_text(json.dumps(cues, ensure_ascii=False, indent=2))
    record = dict(voice_sha256=file_id(output / "voice.wav"), cues_sha256=file_id(output / "cues.json"),
                  sampleRate=RATE, takes=sources)
    (output / "narration.json").write_text(json.dumps(record, indent=2) + "\n")
    return voice, cues
