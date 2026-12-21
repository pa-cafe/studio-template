import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from tools.encode import encode, output_spec, verify_output
from tools.narration import RATE, wav


class OutputTest(unittest.TestCase):
    def test_profiles(self):
        self.assertEqual(output_spec(), ((1920, 1080), 30))
        self.assertEqual(output_spec("preview"), ((1280, 720), 24))
        self.assertEqual(output_spec("release60", portrait=True), ((1080, 1920), 60))
        self.assertEqual(output_spec("4k"), ((3840, 2160), 30))
        self.assertEqual(output_spec("4k60", portrait=True), ((2160, 3840), 60))

    def test_release_rejects_preview_wrong_orientation_and_frame_rate(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            audio = folder / "voice.wav"
            wav(audio, np.zeros(RATE // 2))
            path = folder / "film.mp4"
            for profile in ["preview", "release"]:
                size, fps = output_spec(profile, portrait=True)
                encode(path, [Image.new("RGB", size)] * (fps // 2), size, fps, audio, profile=profile)
                self.assertEqual(verify_output(path, profile, portrait=True)["fps"], fps)
                with self.assertRaises(ValueError):
                    verify_output(path, profile)
                with self.assertRaises(ValueError):
                    verify_output(path, "release60" if profile == "release" else "release", portrait=True)
            previous = path.read_bytes()
            with self.assertRaises(ValueError):
                encode(path, [], *output_spec("preview"), audio)
            with self.assertRaisesRegex(ValueError, "Unexpected frame"):
                encode(path, [Image.new("RGB", (1280, 720))], *output_spec(), audio)
            self.assertFalse(path.with_suffix(".partial.mp4").exists())
            self.assertEqual(path.read_bytes(), previous)
