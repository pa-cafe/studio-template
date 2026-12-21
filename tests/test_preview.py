import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from tools.narration import wav
from tools.preview import export, fingerprint
import numpy as np


class Review(unittest.TestCase):
    def test_export_only_reviewed_version(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            visual, audio = root / "scene", root / "voice"
            visual.write_bytes(b"1")
            audio.write_bytes(b"1")
            target = root / "film.mp4"
            receipt = root / "approved-revision.txt"

            def composition(mix):
                wav(mix, np.zeros(24000))
                return 2, lambda k: Image.new("RGB", (64, 36), "green"), []

            film = SimpleNamespace(root=root, inputs=lambda: [visual, audio], composition=composition, W=64, H=36, fps=2)
            with self.assertRaises(ValueError):
                export(film, target)
            self.assertFalse(target.exists())
            receipt.write_text(fingerprint(film))
            export(film, target)
            existing = target.read_bytes()
            self.assertIn(b"ftyp", existing[:32])
            spec = root / "output.json"
            spec.write_text('{"aspect":"16:9","resolution":"1080p","fps":30}')
            self.assertNotEqual(receipt.read_text(), fingerprint(film))
            receipt.write_text(fingerprint(film))
            with self.assertRaisesRegex(ValueError, "output"):
                export(film, target)
            self.assertEqual(target.read_bytes(), existing)
            spec.unlink()
            receipt.write_text(fingerprint(film))
            for field in ["W", "H", "fps"]:
                with self.subTest(changed=field), patch.object(film, field, getattr(film, field) * 2):
                    self.assertNotEqual(receipt.read_text(), fingerprint(film))
                    with self.assertRaises(ValueError):
                        export(film, target)
                    self.assertEqual(target.read_bytes(), existing)
            for p in [visual, audio]:
                p.write_bytes(b"2")
                with self.assertRaises(ValueError):
                    export(film, target)
                self.assertEqual(target.read_bytes(), existing)
                p.write_bytes(b"1")

            def change(staged, *args, **kwargs):
                staged.write_bytes(b"changed")
                audio.write_bytes(b"3")

            with patch("tools.preview.encode", change), self.assertRaises(ValueError):
                export(film, target)
            self.assertEqual(target.read_bytes(), existing)
