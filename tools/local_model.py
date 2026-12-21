import ctypes
import fcntl
import json
import os
import pwd
import shutil
import signal
import subprocess
import sys
from pathlib import Path

GIB = 1024**3
LOCK = Path(pwd.getpwuid(os.getuid()).pw_dir) / ".local/state/pacafe-media/model.lock"


class Refused(RuntimeError):
    pass


def report(event, **fields):
    print(json.dumps(dict(event=event, **fields)), file=sys.stderr, flush=True)


class Mac:
    def __init__(self):
        if sys.platform != "darwin":
            raise Refused("macOS memory accounting required")
        self.lib = ctypes.CDLL(None, use_errno=True)
        self.ram = self.read("hw.memsize", ctypes.c_uint64()).value
        self.limit = min(6 * GIB, self.ram // 4)

    def read(self, name, buf):
        size = ctypes.c_size_t(ctypes.sizeof(buf))
        if self.lib.sysctlbyname(name.encode(), ctypes.byref(buf), ctypes.byref(size), None, 0):
            raise Refused(f"cannot read {name}: {os.strerror(ctypes.get_errno())}")
        return buf

    def check(self):
        pressure = self.read("kern.memorystatus_vm_pressure_level", ctypes.c_int()).value
        swap_used = self.read("vm.swapusage", (ctypes.c_uint64 * 4)())[2]
        free = shutil.disk_usage("/private/var").free
        if pressure != 1 or swap_used >= self.limit or free < 12 * GIB:
            raise Refused(f"host pressure={pressure}, swapBytes={swap_used}, freeDiskBytes={free}")
        return swap_used

    def memory(self, pid):
        usage = (ctypes.c_uint64 * 64)()
        if self.lib.proc_pid_rusage(pid, 4, ctypes.byref(usage)):
            raise Refused(f"cannot measure pid {pid}")
        resident, footprint, lifetime_peak = usage[8], usage[9], usage[30]
        return resident, max(footprint, lifetime_peak)


def require_guard():
    fd = int(os.environ.get("PACAFE_MODEL_FD", "-1"))
    if fd < 0 or not os.path.samestat(os.fstat(fd), LOCK.stat()):
        raise Refused("start with the local model supervisor")


def supervise(args, *, lock=LOCK, monitor=Mac):
    lock.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    with lock.open("a+b") as guard:
        try:
            fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("local model busy") from None
        host = monitor()
        report("model.admitted", swapBytes=host.check(), limitBytes=host.limit)
        fd = guard.fileno()
        env = dict(os.environ, PACAFE_MODEL_FD=str(fd), HF_HUB_OFFLINE="1", OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
        peak_rss = peak_footprint = 0
        proc = subprocess.Popen([sys.executable, *args], pass_fds=(fd,), env=env)
        try:
            while proc.poll() is None:
                try:
                    rss, footprint = host.memory(proc.pid)
                except Refused:
                    if proc.poll() is not None:
                        break
                    raise
                peak_rss = max(peak_rss, rss)
                peak_footprint = max(peak_footprint, footprint)
                if max(rss, footprint) >= host.limit:
                    raise Refused("model memory limit reached")
                host.check()
                try:
                    proc.wait(timeout=0.25)
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            report("model.finished", pid=proc.pid, status=proc.returncode,
                   peakSampledRssBytes=peak_rss, peakFootprintBytes=peak_footprint)
        return proc.returncode if proc.returncode >= 0 else 128 - proc.returncode


def main(args):
    def stop(signum, frame):
        raise SystemExit(128 + signum)

    previous = signal.signal(signal.SIGTERM, stop)
    try:
        return supervise(args)
    except Refused as exc:
        report("model.refused", reason=str(exc))
        return 75
    finally:
        signal.signal(signal.SIGTERM, previous)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("usage: python -m tools.local_model script.py [args...]")
    sys.exit(main(sys.argv[1:]))
