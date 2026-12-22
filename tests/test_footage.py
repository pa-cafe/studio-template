import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from tools.encode import encode
from tools.footage import FrameSource, inspect, still
from tools.handoff import review_draft


class FootageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.path = self.folder / "clip.mp4"
        frames = (Image.new("RGB", (96, 54), color) for color in ("red", "green", "blue"))
        encode(self.path, frames, (96, 54), 3)
        self.meta = inspect(self.path)
        self.sidecar = self.path.with_suffix(".mp4.json")

    def test_hold_and_play_return_independent_exact_frames(self):
        clip = FrameSource(self.path)
        try:
            held = clip(0)
            expected = held.tobytes()
            held.paste("black", (0, 0, 96, 54))
            for n in (1, 2, 1, 2):
                self.assertGreater(clip(n / 3).getpixel((10, 10))[n], 110)
                self.assertEqual(clip(0).tobytes(), expected)
            self.assertEqual(clip.decode.cache_info().hits, 4)
            self.assertEqual(clip.decode.cache_info().currsize, 2)
        finally:
            clip.close()
        with self.assertRaises(ValueError):
            clip(0)

    def test_bad_recut_keeps_the_previous_video(self):
        for frames in ([], [Image.new("RGB", (10, 8))]):
            with self.assertRaises(ValueError):
                encode(self.path, frames, (96, 54), 3)
            self.assertEqual(inspect(self.path), self.meta)
            self.assertFalse(self.path.with_suffix(".partial.mp4").exists())
        with self.assertRaisesRegex(ValueError, "No audio"):
            encode(self.path, [], (96, 54), 3, copy_audio=True)

    def test_plain_clip_and_exact_still(self):
        self.assertFalse(self.meta["audio"])
        self.assertEqual(self.meta["frames"], 3)
        self.assertNotIn("storySha256", self.meta)
        with Image.open(still(self.path, 2, self.folder)) as frame:
            self.assertGreater(frame.getpixel((32, 21))[2], 240)
        for index in (-1, 3):
            with self.assertRaises(ValueError):
                still(self.path, index, self.folder)

    def test_branch_order_and_dialogue_only_change(self):
        def capture(line):
            panels = [{"frame": 2, "line": line}, {"frame": 0, "line": "回看"}]
            self.sidecar.write_text(json.dumps({**self.meta, "shot": {"story": {"panels": panels}}}))
            clip = inspect(self.path)
            self.assertEqual(clip["panelFrames"], [2, 0])
            self.assertNotIn(line, json.dumps(clip, ensure_ascii=False))
            draft = review_draft([{"id": "test", "narration": "切換"}], {"cut": self.path}, {"copy": self.sidecar})
            return clip, draft["storyboard"]["hash"]

        first, before = capture("出發")
        second, after = capture("再走一次")
        self.assertEqual(first["sha256"], second["sha256"])
        self.assertNotEqual(first["storySha256"], second["storySha256"])
        self.assertNotEqual(before, after)

    def test_wrong_clip_and_impossible_indices(self):
        for change in ({"sha256": "0" * 64}, {"width": 3}, {"frames": 4}, {"fps": 30}, {"durationSec": 8}):
            self.sidecar.write_text(json.dumps({**self.meta, "shot": {}, **change}))
            with self.assertRaisesRegex(ValueError, "metadata mismatch"):
                inspect(self.path)
        for frame in (-1, 3, True):
            shot = {"story": {"panels": [{"frame": frame}]}}
            self.sidecar.write_text(json.dumps({**self.meta, "shot": shot}))
            with self.assertRaisesRegex(ValueError, "Panel outside"):
                inspect(self.path)
