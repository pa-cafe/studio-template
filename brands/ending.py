from functools import lru_cache
from math import sin
from urllib.parse import urlsplit

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw

from .components import place


@lru_cache(16)
def qr(url):
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username is not None:
        raise ValueError("Expected a public HTTPS link")
    code = cv.QRCodeEncoder_create().encode(url)
    return (
        Image.fromarray(np.pad(code, 4, constant_values=255))
        .resize((410, 410), Image.Resampling.NEAREST)
        .convert("RGB")
    )


def link_ending(canvas, graphics, center, elapsed, url, heading, action):
    x, y = center
    code = qr(url)
    ImageDraw.Draw(canvas).rounded_rectangle(
        (x - 214, y - 214, x + 214, y + 214), 18, fill=graphics.cream
    )
    canvas.paste(code, (x - 205, y - 205))
    graphics.label(canvas, heading, 60, x, y - 265, graphics.gold)
    graphics.label(canvas, url.removeprefix("https://"), 44, x, y + 269, graphics.cream)
    place(
        canvas,
        graphics.badge(action + "  ›", 42, graphics.gold),
        x,
        y + 352,
        1 + 0.035 * sin(elapsed * 5),
    )
