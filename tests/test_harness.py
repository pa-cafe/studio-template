import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from tools.check import alignment, audit_audio, same_audio
from tools.encode import encode
from tools.handoff import review_draft
from tools.narration import RATE, Take, assemble, cue_frame, stamp, wav


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.wav = self.folder / "test.wav"
        self.voice = np.random.default_rng(1).uniform(-0.2, 0.2, RATE).astype("float32")
        wav(self.wav, self.voice)
        self.lines = [(0, 0.4, "第一句"), (0.4, 0.9, "第二句")]

    def test_captions_survive_a_gap(self):
        voice, cues = assemble(
            [Take(0, self.wav, self.lines), Take(1.5, self.wav, self.lines)], 3, self.folder
        )
        self.assertEqual(cues[2], (1.5, 1.9, "第一句"))
        self.assertFalse(voice[RATE : RATE * 3 // 2].any())
        self.assertEqual(stamp(60.005), "00:01:00,005")
        self.assertEqual(len(audit_audio(self.folder, self.folder / "voice.wav", 30)), 4)
        (self.folder / "captions.srt").write_text("舊版")
        with self.assertRaisesRegex(ValueError, "SRT"):
            audit_audio(self.folder, self.folder / "voice.wav", 30)

    def test_recut_carries_source_cues_across_a_hold(self):
        for hold in (0, 1.2, 4):
            voice, cues = assemble(
                [
                    Take(0, self.wav, [(0.5, 0.9, "先講後半")], 0.5, 1),
                    Take(0.5 + hold, self.wav, [(0.1, 0.4, "再講前半")], 0, 0.5),
                ],
                1 + hold,
                self.folder,
            )
            self.assertEqual(
                cues, [(0, 0.4, "先講後半"), (round(0.6 + hold, 3), round(0.9 + hold, 3), "再講前半")]
            )
            self.assertFalse(voice[RATE // 2 : round((0.5 + hold) * RATE)].any())
            np.testing.assert_allclose(
                voice[-RATE // 4 : -RATE // 5], self.voice[RATE // 4 : RATE * 3 // 10], atol=5e-5
            )
            self.assertEqual(len(audit_audio(self.folder, self.folder / "voice.wav", 30)), 2)

    def test_recorded_presenter_audio_survives_b_roll(self):
        source = self.folder / "presenter.mp4"
        edit = self.folder / "edited.mp4"

        def frames(color):
            return [Image.new("RGB", (64, 36), color)] * 30

        encode(source, frames("green"), (64, 36), 30, self.wav)
        encode(edit, frames("yellow"), (64, 36), 30, source, copy_audio=True)
        self.assertEqual(len(same_audio(source, edit)), 64)
        assemble([Take(0, source, self.lines)], 1.03, self.folder)
        self.assertEqual(len(audit_audio(self.folder, edit, 30)), 2)
        wav(self.wav, self.voice[::-1])
        encode(edit, frames("yellow"), (64, 36), 30, self.wav)
        with self.assertRaisesRegex(ValueError, "audio tracks"):
            same_audio(source, edit)

    def test_invalid_trims(self):
        for a, b in [(0.1, 1), (0, 0.85), (-0.1, 0.8), (1, 0), (0, 1.1)]:
            with self.assertRaises(ValueError):
                assemble([Take(0, self.wav, self.lines, a, b)], 2, self.folder)

    def test_fail_on_overlapping_takes(self):
        with self.assertRaisesRegex(ValueError, "Overlapping"):
            assemble([Take(0, self.wav, self.lines), Take(0.75, self.wav, self.lines)], 2, self.folder)

    def test_invalid_cues(self):
        for lines in [
            [],
            [(0, 0, "x")],
            [(0, 0.4, " ")],
            [(0, 0.8, "a"), (0.6, 0.9, "b")],
            [(0.2, 2, "c")],
        ]:
            with self.assertRaises(ValueError):
                assemble([Take(0, self.wav, lines)], 1, self.folder)

    def test_whole_frame_shift_preserves_duration_at_half_frames(self):
        for ms in range(1000):
            a = ms / 1000
            self.assertEqual(cue_frame(a + 1.5, 30) - cue_frame(a, 30), 45)
        self.assertEqual(cue_frame(0.15, 30), 5)

    def test_detect_audio_drift(self):
        for shift in [-0.12, 0.12]:
            with self.assertRaisesRegex(ValueError, "Voice mismatch"):
                alignment(self.voice, np.roll(self.voice, int(shift * RATE)), 0.2, 0.8, RATE, 30)

    def test_different_audio_never_passes(self):
        with self.assertRaises(ValueError):
            alignment(self.voice, self.voice[::-1], 0.1, 0.9, RATE, 30)

    def test_handoff_has_no_local_paths_or_approval(self):
        def draft():
            return review_draft(
                [{"id": "intro", "seconds": 1, "narration": "嗨"}], {"film": self.wav}, {}
            )

        item = draft()
        self.assertEqual(item, draft())
        self.assertNotIn(str(self.folder), json.dumps(item))
        self.assertEqual((item["stage"], item["waiting"]), ("visuals", "script"))
        self.assertFalse({"publish", "reviews", "privacy"} & item.keys())
        wav(self.wav, self.voice[::-1])
        self.assertNotEqual(item["storyboard"]["hash"], draft()["storyboard"]["hash"])
