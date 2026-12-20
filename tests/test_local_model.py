import json
import os
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from tools import local_model as model, qwen


class Budget:
    limit = 64 * 1024**2

    def check(self):
        return 0

    def memory(self, pid):
        return 1, 1


class Tiny(Budget):
    memory = model.Mac.memory
    lib = model.ctypes.CDLL(None, use_errno=True)


class ModelTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.lock = self.root / "model.lock"

    def launch(self, code, host=Budget):
        return model.supervise(["-c", code], lock=self.lock, monitor=host)

    def test_independent_process_and_cwd(self):
        child = subprocess.Popen(
            [sys.executable, "-c",
             "import fcntl,time; f=open('model.lock','a+b'); "
             "fcntl.flock(f,fcntl.LOCK_EX); print('ready',flush=True); time.sleep(10)"],
            cwd=self.root, stdout=subprocess.PIPE)
        try:
            self.assertEqual(child.stdout.readline(), b"ready\n")
            with self.assertRaisesRegex(model.Refused, "busy"):
                self.launch("raise AssertionError")
        finally:
            child.kill()
            child.wait()
            child.stdout.close()
        self.assertEqual(self.launch("pass"), 0)

    def test_refuse_before_spawn(self):
        with patch.object(Budget, "check", side_effect=model.Refused("pressure")), \
                patch("subprocess.Popen") as spawn, self.assertRaises(model.Refused):
            self.launch("pass")
        spawn.assert_not_called()

    def test_high_pressure_and_peak_stop_worker(self):
        with patch.object(Budget, "check", side_effect=[0, model.Refused("pressure")]), \
                self.assertRaisesRegex(model.Refused, "pressure"):
            self.launch("import time;time.sleep(10)")
        with patch.object(Budget, "memory", return_value=(0, Budget.limit)), \
                self.assertRaisesRegex(model.Refused, "limit"):
            self.launch("import time;time.sleep(10)")
        self.assertEqual(self.launch("raise SystemExit(13)"), 13)
        self.assertEqual(self.launch("pass"), 0)

    def test_worker_cannot_enter_unmanaged(self):
        with patch.dict(os.environ, {"PACAFE_MODEL_FD": "-1"}), self.assertRaises(model.Refused):
            qwen.worker()

    def test_reuse_and_voice_change(self):
        profile = self.root / "test.json"
        text = self.root / "lines"
        ref = self.root / "ref"
        ref.write_bytes(b"voice")
        text.write_text("# intro\n下雪了。\n下雪了。")
        profile.write_text(json.dumps({"defaultProfile":"test","profiles":{"test":{
            "runtime":"mlx","referenceAudio":"ref","referenceTextFile":"lines"}}}))
        paths = (profile, text, self.root)
        *_, folder, jobs = qwen.plan(*paths)
        self.assertEqual(len(jobs), 1)
        folder.mkdir()
        target = next(iter(jobs.values()))
        with wave.open(str(target), "wb") as f:
            f.setparams((1, 2, 24000, 0, "NONE", ""))
            f.writeframes(bytes(9600))
        with patch.object(qwen, "main", return_value=75) as launch:
            self.assertEqual(qwen.narrate(*paths), 0)
            launch.assert_not_called()
            target.write_bytes(target.read_bytes()[:64])
            self.assertEqual(qwen.narrate(*paths), 75)
            launch.assert_called_once()
        ref.write_bytes(b"changed")
        self.assertNotEqual(folder, qwen.plan(*paths)[3])

    @unittest.skipUnless(sys.platform == "darwin", "requires macOS process counters")
    def test_mac_memory_and_two_supervisors(self):
        first = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "contender"], cwd=self.root,
                                 env=dict(os.environ, PYTHONPATH=str(Path(model.__file__).parents[1])),
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        with first:
            self.assertEqual(first.stdout.readline().strip(), "ready")
            with self.assertRaisesRegex(model.Refused, "busy"):
                self.launch("raise AssertionError", Tiny)
            out, err = first.communicate(timeout=10)
            self.assertEqual(first.returncode, 0, err)
            result = json.loads(err.splitlines()[-1])
            self.assertGreater(result["peakFootprintBytes"], 8 * 1024**2)
            print("two supervisors", result)
        class Small(Tiny):
            limit = 20 * 1024**2

        with self.assertRaisesRegex(model.Refused, "limit"):
            self.launch("import time; a=bytearray(16*1024**2); time.sleep(3)", Small)
        self.assertEqual(self.launch("pass"), 0)

    def test_pressure_swap_disk_and_read_failure(self):
        host = model.Mac.__new__(model.Mac)
        host.limit = 6 * model.GIB
        for pressure, swap, disk in [(2, 0, 32), (4, 0, 32), (1, host.limit, 32), (1, 0, 11)]:
            with patch.object(host, "read", side_effect=[model.ctypes.c_int(pressure), (0, 0, swap)]), \
                    patch("shutil.disk_usage") as space, self.assertRaises(model.Refused):
                space.return_value.free = disk * model.GIB
                host.check()
        with patch.object(host, "read", side_effect=model.Refused("unavailable")), \
                self.assertRaises(model.Refused):
            host.check()


if __name__ == "__main__":
    if sys.argv[1:] == ["contender"]:
        code = "import time; x=bytearray(8*1024**2); print('ready',flush=True); time.sleep(1)"
        sys.exit(model.supervise(["-c", code], lock=Path("model.lock"), monitor=Tiny))
    unittest.main()
