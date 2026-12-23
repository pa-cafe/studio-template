"""Native Pillow comparison using exactly the browser renderer and template assets."""
import hashlib
import io
import json
import shutil
import statistics
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageChops, ImageStat, __version__ as pillow_version

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent.parent
sys.path.insert(0, str(REPO))
from render import render_request  # noqa: E402

fixtures = [
    {"aspect": "16:9", "frame": "right", "caption": "先找主角"},
    {"aspect": "9:16", "frame": "right", "caption": "框往右移"},
]
rows = []
compare_wide = Path(sys.argv[1]) if len(sys.argv)>1 else None
with tempfile.TemporaryDirectory() as temp:
    assets = Path(temp)
    for name, source in {
        "window.png": REPO / "examples/starter/assets/window.png",
        "window-study.ttf": REPO / "examples/starter/assets/window-study.ttf",
        "mark.png": REPO / "brands/default/mark.png",
        "brand.json": REPO / "brands/default/brand.json",
    }.items():
        shutil.copyfile(source, assets / name)
    for spec in fixtures:
        samples = []
        for _ in range(5):
            start = time.perf_counter()
            png = render_request(json.dumps(spec), assets / "window.png", assets)
            samples.append((time.perf_counter() - start)*1000)
        with Image.open(io.BytesIO(png)) as im:
            pixels = im.convert("RGBA").tobytes()
            row = {**spec,"width":im.width,"height":im.height,"pngBytes":len(png),
                   "pixelsSha256":hashlib.sha256(pixels).hexdigest(),"medianRenderMs":statistics.median(samples)}
            if compare_wide and spec["aspect"] == "16:9":
                with Image.open(compare_wide) as browser:
                    diff = ImageChops.difference(im.convert("RGB"), browser.convert("RGB"))
                    row["browserComparison"] = {
                        "pixelsSha256": hashlib.sha256(browser.convert("RGBA").tobytes()).hexdigest(),
                        "meanAbsolutePerChannel": ImageStat.Stat(diff).mean,
                        "maxDifferencePerChannel": [high for _,high in diff.getextrema()],
                        "bbox": diff.getbbox(),
                    }
            rows.append(row)
print(json.dumps({"python":sys.version.split()[0],"pillow":pillow_version,"samples":5,"rows":rows},indent=2,ensure_ascii=False))
