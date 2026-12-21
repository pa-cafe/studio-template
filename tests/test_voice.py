import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
from PIL import Image

from tools.encode import encode
from tools.footage import file_id
from tools.narration import RATE, Take, assemble, srt, wav
from tools.resident import review


class Voice(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = root = Path(tmp.name)
        self.cover = root / "cover.png"
        Image.new("RGB", (1280, 720)).save(self.cover)
        self.video = root / "film.mp4"
        self.voice = root / "voice.wav"
        self.raw = root / "personal-recording.wav"
        signal = np.random.default_rng(3).uniform(-0.18, 0.18, RATE).astype("float32")
        wav(self.raw, signal)
        original, self.lines = assemble([Take(0, self.raw, [(0.15, 0.4, "One"), (0.5, 0.9, "Two")], 0.1)], 1, root)
        wav(root / "mix.wav", original + 0.01 * np.sin(np.arange(RATE) / 12))
        encode(self.video, [Image.new("RGB", (64, 36))] * 30, (64, 36), 30, root / "mix.wav")

    def test_assembly_pins_the_recordings_before_mix_and_rejects_substitution(self):
        receipt = (self.root / "narration.json").read_text()
        self.assertNotIn(self.raw.name, receipt)
        self.assertEqual(json.loads(receipt)["takes"], [
            dict(sha256=file_id(self.raw), at=0, first=4800, end=48000)
        ])
        qa = review(self.video, self.cover, "test", require_voice=True)
        self.assertEqual(qa["voice"]["status"], "verified")
        self.assertEqual(qa["voice"]["sha256"], file_id(self.voice))
        self.assertEqual(qa["checkedCues"], 2)
        self.voice.write_bytes(self.voice.read_bytes() + b"JUNK\0\0\0\0")
        with self.assertRaisesRegex(ValueError, "digest"):
            review(self.video, self.cover, "test")

    def test_revised_subtitles_use_original_voice_without_copying_it(self):
        out = self.root / "edited"
        out.mkdir()
        movie = self.video.rename(out / "revision.mp4")
        cues = out / "cues.json"
        revised = [(*self.lines[0][:2], "First"), self.lines[1]]
        cues.write_text(json.dumps(revised))
        (out / "captions.srt").write_text(srt(revised))
        info = dict(sha256=file_id(movie), voice_sha256=file_id(self.voice), cues_sha256=file_id(cues))
        (out / "manifest.json").write_text(json.dumps(info))
        ref = review(movie, self.cover, "test")
        self.assertEqual(ref["voice"]["status"], "referenced")
        self.assertIsNone(ref["checkedCues"])
        with self.assertRaisesRegex(ValueError, "original"):
            review(movie, self.cover, "test", require_voice=True)
        qa = review(movie, self.cover, "test", self.root, require_voice=True)
        self.assertEqual(qa["voice"]["cuesSha256"], file_id(cues))
        self.assertNotEqual(qa["hash"], ref["hash"])
        self.assertFalse((out / "voice.wav").exists())
        cues.write_text(json.dumps(self.lines))
        with self.assertRaisesRegex(ValueError, "edited cues"):
            review(movie, self.cover, "test", self.root)

    def test_unavailable_track_and_self_reference_cannot_be_verified(self):
        self.voice.unlink()
        self.assertEqual(review(self.video, self.cover, "test")["voice"]["status"], "referenced")
        self.voice.write_bytes(self.video.read_bytes())
        with self.assertRaisesRegex(ValueError, "own narration"):
            review(self.video, self.cover, "test")
        with self.assertRaisesRegex(ValueError, "source recording"):
            assemble([Take(0, self.voice, self.lines)], 1, self.root)
        self.assertEqual(file_id(self.video), file_id(self.voice))

    def test_unpinned_reference_and_missing_voice_are_distinct(self):
        (self.root / "narration.json").unlink()
        a = review(self.video, self.cover, "test")
        self.assertEqual(a["voice"]["status"], "missing")
        self.assertIsNone(a["checkedCues"])
        b = review(self.video, self.cover, "test", self.root)
        self.assertEqual(b["voice"]["status"], "matched")
        self.assertNotEqual(a["hash"], b["hash"])
        with self.assertRaisesRegex(ValueError, "original"):
            review(self.video, self.cover, "test", self.root, require_voice=True)
        self.voice.write_bytes(self.raw.read_bytes())
        with self.assertRaisesRegex(ValueError, "Voice mismatch"):
            review(self.video, self.cover, "test", self.root)
