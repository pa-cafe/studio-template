import unittest
from pathlib import Path

from PIL import Image

from brands.components import Components, caption_box

FONT = Path(__file__).resolve().parents[1] / "examples/starter/assets/window-study.ttf"
BRAND = dict(name="Studio", ink="#132833", cream="#fff7e5", gold="#ffd568", forest="#144b3f")
graphics = Components(BRAND, FONT, Image.new("RGBA", (60, 60), "blue"))


class ComponentTests(unittest.TestCase):
    def test_independent_brand(self):
        tokens = dict(BRAND, name="Other", gold="#ff00ff")
        other = Components(tokens, FONT, Image.new("RGBA", (100, 200), "red"))
        self.assertNotEqual(graphics.signature(), other.signature())
        self.assertEqual(other.badge("Test", 44).getpixel((30, 4)), (255, 0, 255, 255))
        self.assertNotEqual(other.badge("Test", 44), graphics.badge("Test", 44))

    def test_time_and_steps(self):
        canvas = Image.new("RGB", (240, 120))
        graphics.progress(canvas, 10, 10, 100, 0.25)
        graphics.steps(canvas, 10, 40, 100, 2, 3)
        self.assertEqual(canvas.getpixel((20, 10)), (255, 213, 104))
        self.assertEqual(canvas.getpixel((50, 10)), (20, 75, 63))
        self.assertEqual(canvas.getpixel((50, 40)), (255, 213, 104))
        self.assertEqual(canvas.getpixel((42, 40)), (0, 0, 0))
        self.assertEqual(canvas.getpixel((100, 40)), (20, 75, 63))
        self.assertEqual(canvas.getpixel((10, 20)), (0, 0, 0))
        with self.assertRaises(ValueError):
            graphics.steps(canvas, 0, 0, 200, 4, 3)

    def test_caption_only_while_speaking(self):
        for dims in [(1920, 1080), (1080, 1920), (720, 405)]:
            pic = graphics.subtitle("主角回到畫面", dims)
            x, y = caption_box(dims, pic, 0)
            self.assertTrue(0 <= x <= dims[0] - pic.width and 0 <= y <= dims[1] - pic.height)
            for f in [23, 24, 47, 48]:
                image = Image.new("RGB", dims)
                graphics.caption(image, f, [(1, 2, "主角回到畫面")], 24, lambda *_: (8, 5))
                self.assertEqual(bool(image.getbbox()), 24 <= f < 48)
                if image.getbbox():
                    self.assertEqual(image.getbbox()[:2], (8, 5))
