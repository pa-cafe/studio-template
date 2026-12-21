import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from PIL import Image

from tools.footage import file_id
from tools.resident import review
from tools.segments import package, read_delivery, join, probe


def movie(path, *, rate="30000/1001", audio=44100, keyframes=21):
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=s=320x180:r={rate}:d=4",
                    "-f", "lavfi", "-i", f"sine=d=4:r={audio}", "-c:v", "libx264", "-threads", "2",
                    "-g", str(keyframes), "-bf", "3", "-c:a", "aac", "-movflags", "+faststart", str(path)], check=True)


def decoded(path, stream):
    return subprocess.check_output(["ffmpeg", "-v", "error", "-xerror", "-i", str(path), "-map", "0:" + stream,
                                    "-fps_mode", "passthrough", "-f", "hash", "-hash", "sha256", "-"])


class Segments(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.film = self.root / "private-name.mp4"
        self.cover = self.root / "my-cover.png"
        self.folder = self.root / "delivery"
        Image.new("RGB", (1280, 720)).save(self.cover)

    def build(self, limit=80000, **kwargs):
        movie(self.film, **kwargs)
        qa = review(self.film, self.cover, "Test")
        return package(self.film, self.cover, qa, self.folder, limit=limit)

    def test_b_frames_aac_and_variable_sizes_round_trip_without_transcoding(self):
        data = self.build()
        clips = data["parts"]
        self.assertGreater(len(clips), 1)
        self.assertEqual(data, read_delivery(self.folder))
        self.assertEqual(sum(c["frames"] for c in clips), data["review"]["video"]["frames"])
        self.assertNotIn(self.film.name, json.dumps(data))
        self.assertNotIn(str(self.root), json.dumps(data))
        samples = 0
        for part in clips:
            path = self.folder / part["name"]
            self.assertLessEqual(path.stat().st_size, 80000)
            stats = probe(path)[0]
            self.assertEqual(stats["h264"]["packets"], part["frames"])
            self.assertEqual(stats["aac"]["packets"], part["audioPackets"])
            self.assertTrue(decoded(path, "v"))
            pcm = subprocess.check_output(["ffmpeg", "-v", "error", "-xerror", "-i", str(path),
                                           "-map", "0:a", "-f", "s16le", "-"])
            samples += len(pcm) // 2
            self.assertAlmostEqual(samples, min(4 * 44100, round((part["startUs"] + part["durationUs"]) * 44100 / 1e6)), delta=1)
        rebuilt = self.root / "restored.mp4"
        result = join(self.folder, rebuilt)
        self.assertEqual(data["hash"], result["hash"])
        for stream in ("v", "a"):
            self.assertEqual(decoded(rebuilt, stream), decoded(self.film, stream))
        with self.assertRaises(FileExistsError):
            join(self.folder, rebuilt)

    def test_single_clip_is_a_byte_copy_and_existing_deliveries_survive(self):
        data = self.build(limit=3000000, rate="24", audio=48000)
        self.assertEqual(len(data["parts"]), 1)
        self.assertEqual(data["parts"][0]["sha256"], file_id(self.film))
        self.assertEqual(join(self.folder, self.root / "copy.mp4")["sha256"], file_id(self.film))
        with self.assertRaises(FileExistsError):
            package(self.film, self.cover, data["review"], self.folder)

    def test_no_partial_delivery_for_a_keyframe_interval_over_budget(self):
        with self.assertRaisesRegex(ValueError, "keyframe"):
            self.build(keyframes=240)
        self.assertFalse(self.folder.exists())

    def test_missing_replaced_or_reordered_parts_are_rejected_before_join(self):
        data = self.build(rate="30", audio=48000)
        dest = self.root / "bad.mp4"
        manifest = self.folder / "delivery.json"
        raw = manifest.read_bytes()
        data["parts"].reverse()
        manifest.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "manifest"):
            join(self.folder, dest)
        manifest.write_bytes(raw)
        first = self.folder / "part-001.mp4"
        first.write_bytes((self.folder / "part-002.mp4").read_bytes())
        with self.assertRaisesRegex(ValueError, "modified"):
            join(self.folder, dest)
        first.unlink()
        with self.assertRaises(FileNotFoundError):
            join(self.folder, dest)
        self.assertFalse(dest.exists())
