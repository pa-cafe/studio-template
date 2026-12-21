import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image

from tools.encode import output_spec


class Delivery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.spec = self.root / 'output.json'

    def run_tool(self, *args, success=True, module="tools.resident"):
        env = dict(os.environ, PYTHONPATH=str(Path(__file__).resolve().parents[1]))
        run = subprocess.run([sys.executable, '-B', '-m', module, *args],
                             cwd=self.root, env=env, text=True, capture_output=True)
        self.assertEqual(run.returncode, 0 if success else 2, run.stderr)
        return json.loads(run.stdout) if success else run.stderr

    def test_defaults_and_explicit_local_settings(self):
        self.run_tool('init')
        default = {'aspect': '16:9', 'resolution': '1080p', 'fps': 30}
        self.assertEqual(json.loads(self.spec.read_text()), default)
        self.assertEqual(output_spec(default), ((1920, 1080), 30))
        self.run_tool('init', '--renderer', 'pa-media')
        self.run_tool('init', '--fps', '60', success=False)
        self.assertEqual(json.loads(self.spec.read_text()), default)
        target = self.root / 'other.json'
        self.run_tool('init', '--aspect', '9:16', '--resolution', '4K', '--fps', '60', '-o', target)
        self.assertEqual(output_spec(json.loads(target.read_text())), ((2160, 3840), 60))
        for invalid in [dict(default, fps=30.0), dict(default, fps=24), dict(default, aspect='square'),
                        dict(default, resolution='720p'), dict(default, ignored=True), {}]:
            with self.subTest(spec=invalid), self.assertRaises(ValueError):
                output_spec(invalid)

    def test_import_only_the_frozen_output_and_preflight_renderer(self):
        source = self.root / 'production.json'
        for spec in [{'resolution': '4k', 'fps': 30, 'aspect': '16:9'},
                     {'resolution': '1080p', 'fps': 60, 'aspect': '9:16'}]:
            source.write_text(json.dumps({'production': {'output': spec, 'title': 'private'}}))
            self.assertIn('1080p', self.run_tool('init', '--from-production', source, '--renderer', 'pa-media', success=False))
            self.assertFalse(self.spec.exists())
        self.run_tool('init', '--from-production', source, '--fps', '30', success=False)
        self.assertFalse(self.spec.exists())
        self.run_tool('init', '--from-production', source)
        self.assertEqual(json.loads(self.spec.read_text()), spec)
        source.write_text('{"production": {"brand": {}}}')
        self.run_tool('init', '--from-production', source, '-o', 'invalid.json', success=False)
        self.assertFalse((self.root / 'invalid.json').exists())

    def test_proxy_and_master_are_distinct_and_settings_are_part_of_review(self):
        cover = self.root / 'cover.png'
        Image.new('RGB', (1280, 720)).save(cover)
        def make(name, size, fps):
            path = self.root / name
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=s={size}:r={fps}:d=0.2',
                            '-f', 'lavfi', '-i', 'sine=d=0.2', '-threads', '2', str(path)], check=True)
            return ['review', path, cover, 'film']
        proxy = make('preview.mp4', '640x360', 24)
        master = make('film.mp4', '1920x1080', 30)
        self.run_tool(*master, '--master', success=False)
        self.run_tool('init')
        a = self.run_tool(*proxy)
        self.assertEqual(a['output']['fps'], 30)
        self.run_tool(*proxy, '--master', success=False)
        self.assertTrue(self.run_tool(*master, '--master')['master'])
        self.run_tool('init', '--resolution', '4k', '-o', 'uhd.json')
        self.assertNotEqual(a['hash'], self.run_tool(*proxy, '--spec', 'uhd.json')['hash'])
        self.run_tool(*master, '--spec', 'uhd.json', '--master', success=False)
        self.run_tool('init', '--aspect', '9:16', '-o', 'vertical.json')
        self.run_tool(*proxy, '--spec', 'vertical.json', success=False)
        self.run_tool(*proxy, '--spec', 'absent.json', success=False)
        self.run_tool(master[1], module="tools.encode")
        self.run_tool(master[1], '--spec', 'uhd.json', module="tools.encode", success=False)
        self.spec.write_bytes((self.root / 'uhd.json').read_bytes())
        self.run_tool(master[1], module="tools.encode", success=False)
        self.run_tool(master[1], '--profile', 'release', module="tools.encode")
        self.run_tool(master[1], '--spec', 'uhd.json', '--profile', 'release', module="tools.encode", success=False)

    def test_review_checks_display_orientation_and_pixel_aspect(self):
        cover = self.root / 'cover.png'
        Image.new('RGB', (1280, 720)).save(cover)
        self.run_tool('init')
        film = self.root / 'test.mp4'
        for sar in ('1', '2'):
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=1920x1080:r=30:d=0.2',
                            '-f', 'lavfi', '-i', 'sine=d=0.2', '-vf', f'setsar={sar}', '-threads', '2', str(film)], check=True)
            if sar == '1':
                rotated = self.root / 'rotated.mp4'
                subprocess.run(['ffmpeg', '-v', 'error', '-display_rotation', '90', '-i', str(film),
                                '-c', 'copy', str(rotated)], check=True)
                path = rotated
            else:
                path = film
            with self.subTest(sar=sar):
                self.run_tool('review', path, cover, 'film', success=False)
                self.run_tool('review', path, cover, 'film', '--master', success=False)
