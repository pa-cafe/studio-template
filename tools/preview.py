import argparse
import hashlib
import importlib
import io
import json
import os
import re
import sys
import tempfile
import threading
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from tools.encode import encode, output_spec, read_output


def paths(film):
    return sorted({p for p in [*film.inputs(), film.root / "output.json"] if p.is_file()})


def target_spec(film):
    path = film.root / "output.json"
    if not path.exists():
        return None
    spec = read_output(path)
    (w, h), _ = output_spec(spec)
    if film.W * h != film.H * w:
        raise ValueError("Composition aspect must match output.json")
    return spec


def fingerprint(film):
    h = hashlib.sha256(f"{film.W}x{film.H}@{film.fps}\0".encode())
    for p in paths(film):
        with p.open("rb") as f:
            digest = hashlib.file_digest(f, "sha256").digest()
        h.update(os.fsencode(p) + b"\0" + digest)
    return h.hexdigest()


def state(film):
    return [(p, s.st_size, s.st_mtime_ns, s.st_ino) for p in paths(film) for s in [p.stat()]]


def accepted(film, revision):
    receipt = film.root / "approved-revision.txt"
    return receipt.exists() and receipt.read_text().strip() == revision


def require(film, revision):
    if not accepted(film, revision) or fingerprint(film) != revision:
        raise ValueError("請先在預覽室確認目前的音畫版本。")


def export(film, path):
    revision = fingerprint(film)
    require(film, revision)
    spec = target_spec(film)
    if spec and output_spec(spec) != ((film.W, film.H), film.fps):
        raise ValueError("Compose at the dimensions and fps in output.json before exporting")
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        audio_path = Path(folder) / "mix.wav"
        length, frame, _ = film.composition(audio_path)
        staged = Path(folder) / path.name
        encode(staged, map(frame, range(length)), (film.W, film.H), film.fps, audio_path, profile=spec)
        require(film, revision)
        audio_path.replace(path.parent / "mix.wav")
        staged.replace(path)


def serve(film, port, audio_path):
    observed = state(film)
    revision = fingerprint(film)
    spec = target_spec(film)
    target = None
    if spec:
        (w, h), fps = output_spec(spec)
        if (w, h, fps) != (film.W, film.H, film.fps):
            target = f"{w} × {h} · {fps} fps"
    length, frame, cues = film.composition(audio_path)
    changed = threading.Event()
    lock = threading.Lock()
    token = os.urandom(24).hex()
    html = Path(__file__).with_name("preview.html")

    @lru_cache(96)
    def jpeg(k):
        im = frame(k)
        im.thumbnail((540, 960) if im.height > im.width else (960, 540))
        with io.BytesIO() as buf:
            im.save(buf, "JPEG", quality=86)
            return buf.getvalue()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send(self, data, mime, code=200):
            self.send_response(code)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def parse_request(self):
            if not super().parse_request():
                return False
            if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
                self.send_error(403)
                return False
            return True

        def do_GET(self):
            path = urlsplit(self.path).path
            if path == "/":
                return self.send(html.read_bytes(), "text/html; charset=utf-8")
            if path == "/meta":
                data = dict(revision=revision, target=target, width=film.W, height=film.H, fps=film.fps,
                            frames=length, cues=cues, token=token,
                            approved=accepted(film, revision))
                return self.send(json.dumps(data).encode(), "application/json")
            if path == f"/{revision}/audio":
                with audio_path.open("rb") as audio:
                    size = os.fstat(audio.fileno()).st_size
                    r = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
                    lo, hi = (int(r[1]), min(int(r[2] or size-1),size-1)) if r else (0,size-1)
                    if lo > hi:
                        return self.send_error(416)
                    self.send_response(206 if r else 200)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Type", "audio/wav")
                    if r:
                        self.send_header("Content-Range", f"bytes {lo}-{hi}/{size}")
                    self.send_header("Content-Length", str(hi-lo+1))
                    self.end_headers()
                    audio.seek(lo)
                    left = hi-lo+1
                    while left:
                        block = audio.read(min(left,65536))
                        if not block:
                            break
                        self.wfile.write(block)
                        left -= len(block)
                return
            match = re.fullmatch(f"/{revision}/frame/(\\d+)", path)
            if match and 0 <= int(match[1]) < length:
                with lock:
                    data = jpeg(int(match[1]))
                return self.send(data, "image/jpeg")
            self.send_error(404)

        def do_POST(self):
            if self.path != "/approve" or self.headers.get("X-Review") != token:
                return self.send_error(403)
            if fingerprint(film) != revision:
                return self.send_error(409)
            receipt = film.root / "approved-revision.txt"
            with lock:
                temp = receipt.with_suffix(".tmp")
                temp.write_text(revision)
                temp.replace(receipt)
            self.send(b"ok", "text/plain")

    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        def watch():
            while not changed.wait(2):
                if state(film) != observed:
                    changed.set()
                    server.shutdown()
        threading.Thread(target=watch, daemon=True).start()
        print(f"http://127.0.0.1:{port}  {revision[:10]}", flush=True)
        try:
            server.serve_forever()
        finally:
            changed.set()



if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("module")
    parser.add_argument("--port", type=int, default=7141)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        serve(importlib.import_module(args.module), args.port, Path(directory) / "mix.wav")
    os.execv(sys.executable, [sys.executable, "-B", "-m", "tools.preview", *sys.argv[1:]])
