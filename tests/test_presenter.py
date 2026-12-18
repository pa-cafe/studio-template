import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from brands.presenter import Avatar, portrait, recording
from tools.check import same_audio
from tools.encode import encode
from tools.narration import RATE, wav

KIT = Path(__file__).resolve().parents[1] / "brands/default"
BRAND = json.loads((KIT / "brand.json").read_text())


class PresenterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        voice = np.zeros(RATE, dtype=np.float32)
        voice[RATE // 3 : 2 * RATE // 3] = 0.25
        cls.voice = voice
        with tempfile.TemporaryDirectory() as tmp:
            kit = Path(tmp)
            (kit / "brand.json").write_text(json.dumps({"host": "mark.png"}))
            Image.new("RGBA", (16, 16), "white").save(kit / "mark.png")
            expressions = Image.new("RGBA", (64, 32))
            for col in range(4):
                for row in range(2):
                    expressions.putpixel((16 * col + 8, 16 * row + 8), (col, row, 0, 255))
            expressions.save(kit / "mark.expressions.png")
            cls.peek = Avatar(kit, voice, 30)
            atlas = Path(tmp) / "provided.webp"
            sheet = Image.new("RGBA", (128, 144))
            for row in range(9):
                for col in range(8):
                    x, y = col * 16, row * 16
                    sheet.paste((row, col, 0, 255), (x, y, x + 16, y + 16))
            sheet.save(atlas, lossless=True)
            cls.live = Avatar(Path(tmp), voice, 30, live2d=atlas)

    def test_live2d_poses(self):
        host = self.live
        self.assertEqual((host.tile, host.sheet.size), (16, (128, 144)))
        for index, col in [(0, 0), (14, 3), (28, 0)]:
            for turn in [-1, 0, 1]:
                for blink in [False, True]:
                    x, y = (col + 4 * blink) * host.tile, (4 + 4 * turn) * host.tile
                    expected = host.sheet.crop((x, y, x + host.tile, y + host.tile))
                    self.assertEqual(
                        host.frame(index, turn=turn, blink=blink), expected
                    )
        self.assertEqual(host.frame(24), host.frame(24, blink=True))
        self.assertEqual(host.frame(15), host.frame(15, blink=False))

    def test_a_single_brand_image_works_without_a_model_or_overlay(self):
        with tempfile.TemporaryDirectory() as tmp:
            kit = Path(tmp)
            (kit / "brand.json").write_text(json.dumps({"host": "mark.png"}))
            Image.new("RGBA", (60, 30), "red").save(kit / "mark.png")
            actor = Avatar(kit, self.voice, 30)
            frame = actor.frame(0)
            self.assertEqual(frame.getbbox(), (0, 15, 60, 45))
            self.assertEqual(frame, actor.frame(14, turn=1, blink=True))
            with self.assertRaisesRegex(ValueError, "atlas"):
                Avatar(kit, self.voice, 30, live2d=kit / "mark.png")
            with self.assertRaises(FileNotFoundError):
                Avatar(kit, self.voice, 30, live2d=kit / "missing.webp")

    def test_peek_moves_only_eyes_and_mouth(self):
        host = self.peek
        self.assertEqual(host.frame(2, turn=-1), host.frame(2, turn=1))
        for f in (0, 14, 24):
            self.assertEqual(host.frame(f).getchannel("A"), host.head.getchannel("A"))
        self.assertNotEqual(host.frame(1), host.frame(14))
        self.assertNotEqual(host.frame(1), host.frame(24))
        with self.assertRaises(ValueError):
            host.frame(-1)

    def test_portrait_does_not_deform_the_subject(self):
        wide = Image.new("RGB", (300, 100), "white")
        wide.paste("blue", (0, 0, 100, 100))
        wide.paste("red", (200, 0, 300, 100))
        for x, c in [(0, (0, 0, 255)), (0.5, (255, 255, 255)), (1, (255, 0, 0))]:
            pic = portrait(wide, (128, 128), BRAND, focus=(x, 0.5))
            self.assertEqual(pic.getpixel((64, 64))[:3], c)
            self.assertEqual(pic.getpixel((0, 0))[3], 0)
        self.assertEqual(
            portrait(wide, (300, 300), BRAND, shape="cutout").getbbox(),
            (0, 200, 300, 300),
        )
        self.assertEqual(
            portrait(wide, (160, 90), BRAND, shape="panel").size, (160, 90)
        )
        with self.assertRaises(ValueError):
            portrait(wide, (160, 90), BRAND)

    def test_a_roll_timing_and_source_audio(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            voice = np.sin(np.arange(RATE) / 20) * 0.25
            wav(d / "a.wav", voice)
            src = d / "recording.mp4"

            def frame(f):
                frame = Image.new("RGB", (120, 64), "blue")
                frame.paste("red" if f < 12 else "white", (60, 0, 120, 64))
                return frame

            encode(src, (frame(i) for i in range(24)), (120, 64), 24, d / "a.wav")
            series = list(recording(src, 30, (54, 54), focus=(1, 0.5)))
            self.assertEqual(len(series), 30)
            self.assertLess(series[14].getpixel((20, 20))[1], 10)
            self.assertGreater(series[15].getpixel((20, 20))[1], 245)
            target = d / "output.mp4"
            encode(
                target,
                (portrait(im, im.size, BRAND).convert("RGB") for im in series),
                (54, 54),
                30,
                src,
                copy_audio=True,
            )
            self.assertEqual(len(same_audio(src, target)), 64)
