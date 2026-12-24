"""Same brand components as native Studio; arithmetic and Pillow only."""
import io
import json
from pathlib import Path
from PIL import Image, ImageOps
from brands.components import Components, place

CAPTIONS = {"先找主角", "直接置中", "框往右移", "主角回到畫面"}
SIZES = {"16:9": (1280, 720), "9:16": (720, 1280)}
Image.MAX_IMAGE_PIXELS = 12_000_000

def render_request(spec_json, input_path, assets=Path("/assets")):
    spec = json.loads(spec_json)
    if set(spec) != {"aspect", "frame", "caption"} or spec["aspect"] not in SIZES or spec["frame"] not in {"center", "right"} or spec["caption"] not in CAPTIONS:
        raise ValueError("Invalid image recipe")
    with Image.open(input_path, formats=["PNG", "JPEG", "WEBP"]) as source:
        if source.width * source.height > 12_000_000 or getattr(source, 'n_frames', 1) != 1:
            raise ValueError("Image exceeds limits or is animated")
        source.load()
        source = ImageOps.exif_transpose(source).convert("RGB")
    size = SIZES[spec["aspect"]]
    im = ImageOps.fit(source, size, Image.Resampling.LANCZOS, centering=(0.85 if spec["frame"] == "right" else 0.5, 0.5))
    tokens = json.loads((assets / "brand.json").read_text())
    art = Components(tokens, assets / "window-study.ttf", Image.open(assets / "mark.png").convert("RGBA"))
    place(im, art.signature(), round(size[0] * 0.15), 55, scale=0.8)
    art.caption(im, 0, [(0, 1, spec["caption"])], 30)
    art.progress(im, 0, size[1]-6, size[0], 0.75, 12)
    result = io.BytesIO()
    im.save(result, format="PNG", optimize=False)
    return result.getvalue()
