import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
from zipfile import ZipFile, ZIP_DEFLATED

from .footage import inspect


def pack(target):
    root = Path(__file__).resolve().parents[1]
    names = """
    LICENSE RESIDENT.md requirements.txt package.json package-lock.json
    skills/packaging-studio/SKILL.md contract.js demo.js render.js worker.js server.js web/index.html
    brands/cover.html brands/__init__.py brands/components.py brands/presenter.py brands/ending.py
    tools/__init__.py tools/resident.py tools/narration.py tools/footage.py tools/check.py
    tools/encode.py tools/preview.py tools/preview.html tools/qwen.py tools/local_model.py
    tools/handoff.py tools/live2d.mjs tools/series.js tools/youtube.js
    """.split()
    with ZipFile(target, 'x', compression=ZIP_DEFLATED) as z:
        for name in names:
            source = root / name
            if source.is_symlink() or not source.resolve().is_relative_to(root):
                raise ValueError('Expected a local tool')
            z.write(source, name)


def inventory(clips):
    have = {s: bool(shutil.which(s)) for s in ['ffmpeg','ffprobe','node','npm']}
    modules = {s: importlib.util.find_spec(s) is not None for s in ['PIL','numpy','cv2','mlx_audio','opencc','soundfile']}
    return {'commands': have, 'modules': modules,
            'qwenRuntimeInstalled': sys.platform == 'darwin' and all(modules[k] for k in ['mlx_audio','opencc','soundfile','numpy']),
            'footage': [dict(name=p.name, **inspect(p)) for p in clips]}


def review(video, cover, title, alignment=None, inputs=()):
    if not title.strip() or not cover.is_file():
        raise ValueError('Provide title and thumbnail')
    picture = inspect(cover)
    if (picture['width'], picture['height']) != (1280, 720) or picture['audio']:
        raise ValueError('Expected a 1280 × 720 thumbnail')
    info = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name:format=format_name',
        '-of', 'json', str(cover.resolve()),
    ]))
    codecs = [s.get('codec_name') for s in info['streams']]
    if codecs not in (['mjpeg'], ['png']) or info['format']['format_name'] not in ('image2', 'image2pipe', 'png_pipe', 'jpeg_pipe'):
        raise ValueError('Expected JPEG or PNG')
    clip = inspect(video)
    if not clip['audio'] or not clip['fps'] or clip['durationSec'] <= 0:
        raise ValueError('Expected a playable cut with audio')
    audio = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-xerror', '-nostdin', '-i', str(video.resolve()),
        '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-',
    ])
    if not audio.strip(b'\x00'):
        raise ValueError('Silent preview audio')

    def digest(path):
        with path.open('rb') as f:
            return hashlib.file_digest(f,'sha256').hexdigest()
    files = list(inputs)
    counts = None
    if alignment:
        from .check import audit_audio
        counts = len(audit_audio(alignment, video, clip['fps']))
        files.extend(alignment / s for s in ('voice.wav','captions.srt','cues.json'))
    data = dict(title=title, video=clip, cover=picture['sha256'], supporting=[digest(p) for p in files], checkedCues=counts)
    data['hash'] = hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()
    return data


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='action', required=True)
    sub.add_parser('pack').add_argument('target', type=Path)
    sub.add_parser('inspect').add_argument('clips', nargs='*', type=Path)
    check = sub.add_parser('review')
    check.add_argument('video', type=Path)
    check.add_argument('cover', type=Path)
    check.add_argument('title')
    check.add_argument('--alignment', type=Path)
    check.add_argument('--input', type=Path, action='append', default=[])
    args = parser.parse_args()
    if args.action == 'pack':
        pack(args.target)
    else:
        result = inventory(args.clips) if args.action == 'inspect' else review(args.video, args.cover, args.title, args.alignment, args.input)
        print(json.dumps(result, ensure_ascii=False, indent=2))
