import tempfile
import unittest
from pathlib import Path

from PIL import Image
from tools.resident import review, inventory, pack
import zipfile
import subprocess


class Resident(unittest.TestCase):
    def test_kit_is_explicit_and_has_no_examples(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'kit.zip'
            pack(path)
            with zipfile.ZipFile(path) as z:
                self.assertIn('tools/qwen.py', z.namelist())
                self.assertIn('tools/resident.py', z.namelist())
                self.assertFalse(any(s.endswith(('.mp4','.wav','.png','.env')) or 'examples/' in s for s in z.namelist()))
                z.extractall(tmp)
            subprocess.run(['python3','-S','-m','tools.resident','inspect'], cwd=tmp, check=True, capture_output=True)

    def test_review_is_bound_to_cover_and_media(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            video = root / 'test.mp4'
            cover = root / 'cover.png'
            subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=s=320x180:d=1','-f','lavfi','-i','sine=d=1',str(video)],check=True)
            self.assertTrue(inventory([video])['footage'][0]['audio'])
            with self.assertRaises(ValueError):
                review(video, cover, 'title')
            Image.new('RGB',(1280,720),'green').save(cover)
            first = review(video, cover, 'title')
            self.assertNotIn('approved', str(first))
            self.assertNotEqual(review(video, cover, 'other')['hash'], first['hash'])
            Image.new('RGB',(1280,720),'red').save(cover)
            self.assertNotEqual(review(video, cover, 'title')['hash'], first['hash'])
            Image.new('RGB',(320,180)).save(cover)
            with self.assertRaises(ValueError):
                review(video, cover, 'title')

    def test_an_mjpeg_recording_cannot_stand_in_for_a_cover(self):
        with tempfile.TemporaryDirectory() as tmp:
            clip = Path(tmp) / 'clip.avi'
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=4:d=1',
                            '-c:v', 'mjpeg', '-threads', '1', str(clip)], check=True)
            with self.assertRaisesRegex(ValueError, 'JPEG or PNG'):
                review(clip, clip, 'title')

    def test_silent_track_is_not_a_preview_voice(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            video, cover = root / 'silent.mp4', root / 'cover.jpg'
            Image.new('RGB', (1280, 720)).save(cover)
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=320x180:d=1',
                            '-f', 'lavfi', '-i', 'anullsrc', '-t', '1', str(video)], check=True)
            with self.assertRaisesRegex(ValueError, 'Silent'):
                review(video, cover, 'title')
