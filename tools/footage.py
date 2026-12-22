import argparse
import hashlib
import json
import math
import subprocess
from fractions import Fraction
from functools import lru_cache
from pathlib import Path


class FrameSource:
    def __init__(self, path):
        import cv2

        self.clip = cv2.VideoCapture(str(path))
        self.fps = self.clip.get(cv2.CAP_PROP_FPS)
        self.frames = int(self.clip.get(cv2.CAP_PROP_FRAME_COUNT))
        if not self.clip.isOpened() or not self.fps > 0 or self.frames < 1:
            self.clip.release()
            raise ValueError("Expected a seekable video")
        self.decode = lru_cache(maxsize=2)(self._decode)

    def _decode(self, index):
        import cv2
        from PIL import Image

        pos = int(self.clip.get(cv2.CAP_PROP_POS_FRAMES))
        if pos > index or index - pos > 8:
            if not self.clip.set(cv2.CAP_PROP_POS_FRAMES, index):
                raise ValueError("Cannot seek to frame")
        else:
            for _ in range(index - pos):
                if not self.clip.grab():
                    raise ValueError("Cannot advance video")
        ok, pixels = self.clip.read()
        if not ok:
            raise ValueError("Cannot decode frame")
        return Image.fromarray(cv2.cvtColor(pixels, cv2.COLOR_BGR2RGB))

    def __call__(self, seconds):
        if not self.clip.isOpened():
            raise ValueError("Video is closed")
        index = min(self.frames - 1, max(0, int(seconds * self.fps + 1e-5)))
        return self.decode(index).copy()

    def close(self):
        self.decode.cache_clear()
        self.clip.release()


def file_id(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inspect(path):
    result = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries",
        "stream=codec_type,width,height,avg_frame_rate,nb_frames,duration:format=duration",
        "-of", "json", str(path.resolve()),
    ])
    probe = json.loads(result)
    streams = probe.get("streams", [])
    video = next((s for s in streams if s["codec_type"] == "video"), None)
    if video is None:
        raise ValueError("Expected a video stream")
    rate = video.get("avg_frame_rate", "0/0")
    clip = {
        "sha256": file_id(path),
        "width": video["width"],
        "height": video["height"],
        "fps": float(Fraction(rate)) if rate != "0/0" else None,
        "frames": int(video["nb_frames"]) if "nb_frames" in video else None,
        "durationSec": float(video.get("duration") or probe["format"].get("duration", 0)),
        "audio": any(s["codec_type"] == "audio" for s in streams),
    }
    sibling = path.with_suffix(path.suffix + ".json")
    if sibling.is_file():
        data = json.loads(sibling.read_text(encoding="utf-8"))
        if isinstance(data, dict) and "shot" in data:
            if not isinstance(data["shot"], dict) or not clip["frames"] or not clip["fps"]:
                raise ValueError("Invalid recording metadata")
            for key in ("sha256", "width", "height", "fps", "frames"):
                if data.get(key) != clip[key]:
                    raise ValueError(f"Recording metadata mismatch: {key}")
            if not math.isclose(data.get("durationSec", -1), clip["durationSec"], abs_tol=0.5 / clip["fps"]):
                raise ValueError("Recording metadata mismatch: durationSec")
            story = data["shot"].get("story")
            if story is not None:
                if not isinstance(story, dict) or not isinstance(story.get("panels"), list):
                    raise ValueError("Invalid recording story")
                panels = [p.get("frame") if isinstance(p, dict) else None for p in story["panels"]]
                if not all(type(i) is int and 0 <= i < clip["frames"] for i in panels):
                    raise ValueError("Panel outside recording")
                raw = json.dumps(story, sort_keys=True, ensure_ascii=False).encode()
                clip["storySha256"] = hashlib.sha256(raw).hexdigest()
                clip["panelFrames"] = panels
    return clip


def still(path, frame, folder):
    if frame < 0:
        raise ValueError("Negative frame")
    image = subprocess.check_output([
        "ffmpeg", "-v", "error", "-nostdin", "-i", str(path.resolve()), "-map", "0:v:0",
        "-vf", f"select=eq(n\\,{frame})", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-",
    ])
    if not image:
        raise ValueError("Frame outside recording")
    folder.mkdir(parents=True, exist_ok=True)
    output = folder / f"{hashlib.sha256(image).hexdigest()}-{frame}.png"
    output.write_bytes(image)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Inspect a recording or extract one zero-based frame.")
    parser.add_argument("video", type=Path)
    parser.add_argument("--frame", type=int)
    args = parser.parse_args()
    result = inspect(args.video)
    if args.frame is not None:
        result["still"] = str(still(args.video, args.frame, Path("out/stills")))
    print(json.dumps(result, indent=2))
