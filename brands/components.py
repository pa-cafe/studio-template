from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont

from tools.narration import cue_frame


def place(canvas, pic, x, y, scale=1, angle=0):
    if scale <= 0.01:
        return
    if scale != 1:
        pic = pic.resize(
            (max(1, round(pic.width * scale)), max(1, round(pic.height * scale))),
            Image.Resampling.BILINEAR,
        )
    if angle:
        pic = pic.rotate(angle, expand=True, resample=Image.Resampling.BILINEAR)
    canvas.paste(pic, (round(x - pic.width / 2), round(y - pic.height / 2)), pic)


def caption_box(size, pic, frame):
    w, h = size
    return (
        (w - pic.width) // 2,
        (h - round(h * (380 / 1920 if h > w else 124 / 1080))) - pic.height // 2,
    )


class Components:
    def __init__(self, tokens, font_path, logo):
        self.font_path = font_path
        self.logo = logo.crop(logo.getbbox())
        self.name = tokens["name"]
        self.ink = tokens["ink"]
        self.cream = tokens["cream"]
        self.gold = tokens["gold"]
        self.track = tokens["forest"]
        self.font = lru_cache(80)(self.font)
        self.lettering = lru_cache(180)(self.lettering)
        self.badge = lru_cache(64)(self.badge)
        self.subtitle = lru_cache(48)(self.subtitle)
        self.signature = lru_cache(1)(self.signature)

    def font(self, size):
        return ImageFont.truetype(str(self.font_path), size)

    def lettering(self, text, size, color, stroke=0):
        f = self.font(size)
        x, y, r, b = f.getbbox(text, stroke_width=stroke)
        pic = Image.new("RGBA", (r - x + 12, b - y + 12))
        ImageDraw.Draw(pic).text(
            (6 - x, 6 - y), text, font=f, fill=color, stroke_width=stroke, stroke_fill=self.ink
        )
        return pic

    def label(self, im, text, size, x, y, color=None, scale=1, angle=0, stroke=0):
        place(im, self.lettering(text, size, color or self.cream, stroke), x, y, scale, angle)

    def badge(self, text, size, bg=None, fg=None):
        bg, fg = bg or self.gold, fg or self.ink
        lettering_im = self.lettering(text, size, fg)
        w, h = lettering_im.width + size, lettering_im.height + int(0.5 * size)
        pic = Image.new("RGBA", (w + 4, h + 8))
        d = ImageDraw.Draw(pic)
        for offset, c in [(6, self.ink), (0, bg)]:
            d.polygon([(0, h + offset), (14, offset), (w, offset), (w - 14, h + offset)], fill=c)
        place(pic, lettering_im, w / 2, h / 2)
        return pic

    def subtitle(self, text, canvas_size):
        width, height = canvas_size
        vertical = height > width
        reference = (1080, 1920) if vertical else (1920, 1080)
        scale = min(width / reference[0], height / reference[1])
        if scale < 1:
            source = self.subtitle(text, reference)
            return source.resize(
                tuple(max(1, round(n * scale)) for n in source.size), Image.Resampling.LANCZOS
            )
        max_width = 870 if vertical else 1610
        size = 64 if vertical else 61
        while (glyph := self.lettering(text, size, self.cream)).width > max_width:
            if size <= 8:
                raise ValueError("Caption needs a line break")
            size -= 2
        w, h = glyph.width + 54, glyph.height + 26
        pic = Image.new("RGBA", (w, h))
        d = ImageDraw.Draw(pic)
        d.rounded_rectangle((0, 0, w - 1, h - 1), 19, fill=self.ink)
        d.rounded_rectangle((13, 21, 19, h - 21), 3, fill=self.gold)
        place(pic, glyph, w / 2 + 4, h / 2)
        return pic

    def signature(self):
        pic = Image.new("RGBA", (309, 91))
        d = ImageDraw.Draw(pic)
        d.rounded_rectangle((17, 10, 307, 80), 34, fill=self.ink, outline=self.gold, width=3)
        place(pic, self.logo, 48, 44, min(89 / self.logo.width, 92 / self.logo.height))
        size = 33
        while size > 8 and self.lettering(self.name, size, self.cream).width > 245:
            size -= 1
        self.label(pic, self.name, size, 187, 44, self.cream)
        return pic

    def caption(self, im, frame, cues, fps, position=caption_box):
        for a, b, text in cues:
            if cue_frame(a, fps) <= frame < cue_frame(b, fps):
                pic = self.subtitle(text, im.size)
                im.paste(pic, position(im.size, pic, frame), pic)
                break

    def progress(self, im, x, y, width, fraction, thickness=6):
        if not 0 <= fraction <= 1:
            raise ValueError("Progress must be in [0, 1]")
        draw = ImageDraw.Draw(im)
        draw.line((x, y, x + width, y), fill=self.track, width=thickness)
        if fraction:
            draw.line((x, y, x + width * fraction, y), fill=self.gold, width=thickness)

    def steps(self, im, x, y, width, current, total, thickness=6, gap=5):
        if not 1 <= current <= total or width < total + gap * (total - 1):
            raise ValueError("Invalid step or insufficient width")
        stride = (width + gap) / total
        for i in range(total):
            self.progress(im, x + i * stride, y, stride - gap, int(i < current), thickness)
