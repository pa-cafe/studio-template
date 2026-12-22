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

class CaptionEdit(unittest.TestCase):
    def test_revision_bound_caption(self):
        from tools.preview import caption_file, edit_caption
        from tools.narration import srt
        import json
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "cues.json"
            cues = [[0, 1, "原文"]]
            path.write_text(json.dumps(cues))
            track = root / "captions.srt"
            track.write_text(srt(cues))
            film = SimpleNamespace(root=root, W=96, H=54, fps=30, inputs=lambda: [path])
            self.assertIsNone(caption_file(film, cues))
            film.editable_cues = cues
            old = fingerprint(film)
            for idx, text in [(-1, "a"), (0, ""), (0, "a\nb")]:
                with self.assertRaises(ValueError):
                    edit_caption(film, old, cues, idx, text)
            new = edit_caption(film, old, cues, 0, "修改")
            self.assertNotEqual(new, old)
            self.assertEqual(json.loads(path.read_text()), [[0, 1, "修改"]])
            self.assertIn("修改", track.read_text())
            with self.assertRaises(ValueError):
                edit_caption(film, old, cues, 0, "舊版")

    def test_movie(self):
        from tools.preview import encode_preview
        import io
        import subprocess
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            buf = io.BytesIO()
            Image.new("RGB", (96, 54)).save(buf, "JPEG")
            wav(root / "mix.wav", np.zeros(48000))
            target = root / "cache.mp4"
            encode_preview(target, 30, 30, lambda n: buf.getvalue(), root / "mix.wav")
            count = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=nb_frames", "-of", "csv=p=0", str(target)])
            self.assertEqual(int(count), 30)
