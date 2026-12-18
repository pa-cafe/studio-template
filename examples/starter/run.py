import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from brands.components import Components, place
from tools.check import same_audio
from tools.encode import encode
from tools.footage import inspect
from tools.handoff import review_draft
from tools.narration import RATE, srt, wav

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
KIT = ROOT.parents[1] / "brands" / (ROOT / "brand.txt").read_text().strip()
OUT = Path("out") / f"{ROOT.name}-film"
FPS = 30
SECONDS = 8
CUES = [
    (0, 1.9, "先看右邊的咖啡"),
    (1.9, 3.7, "直接置中只剩窗景"),
    (3.7, 5.8, "讓取景框跟上"),
    (5.8, SECONDS, "主角回到畫面"),
]


def ease(t):
    t = min(1, max(t, 0))
    return t * t * (3 - 2 * t)


def soundtrack():
    audio = np.zeros(SECONDS * RATE)
    for start, key in [(0, 60), (0.24, 67), (1.9, 55), (3.7, 60), (4.2, 64), (4.7, 67), (5.8, 72), (6, 76)]:
        t = np.arange(RATE * 2) / RATE
        phase = math.tau * 440 * 2 ** ((key - 69) / 12) * t
        tone = (np.sin(phase) + 0.2 * np.sin(2 * phase)) * np.exp(-4 * t)
        i = round(start * RATE)
        audio[i:i + len(t)] += 0.15 * tone * np.minimum(1, 80 * t)
    wav(OUT / "chimes.wav", audio)


def draw(source, art, vertical):
    wide = source.resize((1920, 1080), Image.Resampling.LANCZOS)
    inset = source.resize((704, 396), Image.Resampling.LANCZOS)
    shade = Image.new("RGB", wide.size, art.ink)
    for frame in range(SECONDS * FPS):
        t = frame / FPS
        close = ease((t - 1.15) / 0.75)
        follow = ease((t - 3.7) / 1.65)
        center = 640 + 366 * follow
        radius = 640 - 437.5 * close
        color = art.gold if follow < 0.95 else art.cream
        if vertical:
            x = round((640 + 366 * (1 - close + follow)) * 2)
            shot = source.resize((1080, 1920), Image.Resampling.LANCZOS, (x - 405, 0, x + 405, 1440))
            y = 192 - round(30 * ease(t / 0.5))
            draw = ImageDraw.Draw(shot)
            draw.rounded_rectangle((175, y - 13, 905, y + 409), 16, fill=art.ink)
            shot.paste(inset, (188, y))
            cursor = 188 + round(x * 704 / source.width)
            draw.rectangle((cursor - 111, y, cursor + 111, y + 396), outline=color, width=9)
            place(shot, art.signature(), 212, 82)
        else:
            x1, x2 = round((center - radius) * 1.5), round((center + radius) * 1.5)
            shot = Image.blend(wide, shade, 0.84 * close)
            shot.paste(wide.crop((x1, 0, x2, 1080)), (x1, 0))
            draw = ImageDraw.Draw(shot)
            if close:
                draw.rectangle((x1, 4, x2 - 1, 1075), outline=color, width=8)
            if close > 0.9:
                art.label(shot, "9:16", 94, 301, 455, art.gold, scale=close)
                art.label(shot, "直接置中" if t < 3.7 else "框往右移" if t < 5.8 else "先找主角",
                          76, 301, 575, scale=close)
            place(shot, art.signature(), 202, 88)
        art.caption(shot, frame, CUES, FPS)
        art.progress(shot, 0, shot.height - 6, shot.width, (frame + 1) / (SECONDS * FPS), 12)
        yield shot


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    tokens = json.loads((KIT / "brand.json").read_text())
    logo = Image.open(KIT / tokens.get("logo", tokens["host"])).convert("RGBA")
    art = Components(tokens, ASSETS / "window-study.ttf", logo)
    source = Image.open(ASSETS / "window.png").convert("RGB")
    soundtrack()
    captions = OUT / "captions.srt"
    captions.write_text(srt(CUES), encoding="utf-8")
    previews = {}
    for name, size in [("wide", (1920, 1080)), ("vertical", (1080, 1920))]:
        target = OUT / f"{name}.mp4"
        encode(target, draw(source, art, name == "vertical"), size, FPS, OUT / "chimes.wav")
        previews[name] = target
    checks = {key: inspect(path) for key, path in previews.items()}
    for item in checks.values():
        if item["frames"] != SECONDS * FPS or item["fps"] != FPS or not item["audio"]:
            raise ValueError("Unexpected encoded preview")
    checks["audioSha256"] = same_audio(*previews.values())
    (OUT / "checks.json").write_text(json.dumps(checks, indent=2))
    beats = [{"id": f"shot-{i}", "seconds": b - a, "narration": line}
             for i, (a, b, line) in enumerate(CUES)]
    draft = review_draft(beats, previews, {"captions": captions})
    (OUT / "review-draft.json").write_text(json.dumps(draft, ensure_ascii=False, indent=2))
    print(OUT, draft["storyboard"]["hash"])


if __name__ == "__main__":
    main()
