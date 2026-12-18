import json
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps

from tools.narration import RATE


class Avatar:
    def __init__(self, kit, voice, fps, *, live2d=None):
        if not 0 < fps <= RATE or voice.ndim != 1 or not len(voice):
            raise ValueError("Use a mono voice track and positive frame rate")
        self.fps = fps
        edges = (np.arange(int(np.ceil(len(voice) * fps / RATE))) * RATE / fps).astype(
            int
        )
        self.frames = len(edges)
        self.head = None
        self.sheet = None
        if live2d is None:
            brand = json.loads((kit / "brand.json").read_text())
            artwork = kit / brand["host"]
            self.head = Image.open(artwork).convert("RGBA")
            atlas = artwork.with_suffix(".expressions.png")
            if not atlas.is_file():
                side = max(self.head.size)
                self.head = ImageOps.pad(self.head, (side, side))
                return
            cols, rows = 4, 2
        else:
            atlas, cols, rows = live2d, 8, 9
        self.sheet = Image.open(atlas).convert("RGBA")
        self.tile = self.sheet.width // cols
        if (
            self.tile * cols != self.sheet.width
            or self.tile * rows != self.sheet.height
        ):
            raise ValueError("Invalid avatar atlas dimensions")
        if self.head is not None:
            self.head = ImageOps.pad(
                self.head, (self.tile, self.tile), Image.Resampling.LANCZOS
            )
        energy = np.sqrt(
            np.add.reduceat(np.square(voice, dtype=np.float32), edges)
            / np.diff(np.append(edges, len(voice)))
        )
        smooth = np.convolve(energy, [0.6, 0.3, 0.1])[: len(edges)]
        self.mouth = np.rint(
            np.interp(smooth, [0.009, 0.045, 0.14], [0, 1.6, 3])
        ).astype(int)

    def frame(self, index, *, turn=0, blink=None):
        if not 0 <= index < self.frames:
            raise ValueError("Frame outside voice track")
        if self.sheet is None:
            return self.head.copy()
        t = index / self.fps % 9.1
        if blink is None:
            blink = any(abs(t - at) < 0.065 for at in (0.80, 4.17, 4.46, 7.52))
        mouth = int(self.mouth[index])
        if self.head is None:
            col = mouth + 4 * int(bool(blink))
            row = round(4 + 4 * max(-1, min(1, turn)))
        else:
            col, row = mouth, int(bool(blink))
        x, y = col * self.tile, row * self.tile
        layer = self.sheet.crop((x, y, x + self.tile, y + self.tile))
        if self.head is not None:
            pose = Image.alpha_composite(self.head, layer)
            pose.putalpha(self.head.getchannel("A"))
            return pose
        return layer


@lru_cache(24)
def matte(size, shape):
    w, h = size
    if shape == "circle" and w != h:
        raise ValueError("A circle needs a square box")
    if shape not in ("circle", "panel"):
        raise ValueError(f"Unknown frame style: {shape}")
    mask = Image.new("L", (w * 2, h * 2))
    r = w if shape == "circle" else round(min(w, h) * 0.15)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 2 * w - 1, 2 * h - 1), r, fill=255)
    return mask.resize(size, Image.Resampling.LANCZOS)


def portrait(image, size, brand, *, shape="circle", focus=(0.5, 0.5)):
    w, h = size
    if min(w, h) < 8 or any(not 0 <= v <= 1 for v in focus):
        raise ValueError("Invalid presenter size or focus")
    source = image.convert("RGBA")
    if shape == "cutout":
        layer = Image.new("RGBA", size)
        character = ImageOps.contain(source, size, Image.Resampling.LANCZOS)
        layer.alpha_composite(
            character, ((w - character.width) // 2, h - character.height)
        )
        return layer
    rim = max(1, round(min(size) * 0.014))
    inner = w - 2 * rim, h - 2 * rim
    body = Image.new("RGBA", inner, brand["ink"])
    body.alpha_composite(
        ImageOps.fit(source, inner, Image.Resampling.LANCZOS, centering=focus)
    )
    layer = Image.new("RGBA", size, brand["gold"])
    layer.paste(body, (rim, rim), matte(inner, shape))
    layer.putalpha(matte(size, shape))
    return layer


def recording(path, fps, size, *, focus=(0.5, 0.5)):
    path = Path(path).resolve(strict=True)
    w, h = size
    if fps <= 0 or min(size) < 1 or any(not 0 <= v <= 1 for v in focus):
        raise ValueError("Invalid recording format or focus")
    filters = f"fps={fps},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}:(iw-ow)*{focus[0]}:(ih-oh)*{focus[1]},setsar=1"
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-vf",
        filters,
        "-an",
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        "-",
    ]
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        try:
            seen = False
            while data := proc.stdout.read(w * h * 4):
                if len(data) != w * h * 4:
                    raise ValueError("Truncated camera frame")
                seen = True
                yield Image.frombytes("RGBA", size, data)
            if proc.wait() or not seen:
                raise ValueError("Cannot decode recording")
        finally:
            if proc.poll() is None:
                proc.terminate()
