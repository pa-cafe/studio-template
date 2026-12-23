import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from zipfile import ZipFile, ZIP_DEFLATED

from .encode import output_spec, read_output, verify_output
from .footage import file_id, inspect
from .room import Room, assignment, read_production, submit, text_script
from .segments import digest, join, package
from .voice import reference


def initialize(args):
    if args.from_production:
        if args.aspect or args.resolution or args.fps:
            raise ValueError("Use the assigned output or set local options, not both")
        film = read_production(args.from_production)
        if not isinstance(film, dict) or not isinstance(film.get('output'), dict):
            raise ValueError("Missing production.output. Check the assignment before starting.")
        spec = film['output']
    else:
        spec = dict(aspect=args.aspect or '16:9', resolution=args.resolution or '1080p', fps=args.fps or 30)
    (width, height), fps = output_spec(spec)
    if args.renderer == 'pa-media' and (spec['resolution'] != '1080p' or fps != 30):
        raise ValueError("pa-media supports 1080p at 30 fps only. Use tools.encode for this assignment.")
    if args.output.exists():
        if read_output(args.output) != spec:
            raise ValueError("Output already set. Use a new file for a different version.")
    else:
        with args.output.open('x', encoding='utf-8') as f:
            f.write(json.dumps(spec, indent=2) + '\n')
    return dict(output=spec, width=width, height=height, spec=str(args.output))


def pack(target):
    root = Path(__file__).resolve().parents[1]
    names = """
    LICENSE RESIDENT.md requirements.txt package.json package-lock.json
    skills/packaging-studio/SKILL.md contract.js demo.js render.js worker.js server.js web/index.html
    brands/cover.html brands/__init__.py brands/components.py brands/presenter.py brands/ending.py
    tools/__init__.py tools/resident.py tools/narration.py tools/footage.py tools/check.py tools/voice.py tools/segments.py tools/room.py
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


def review(video, cover, title, alignment=None, inputs=(), *, spec=None, master=False, require_voice=False, production=None):
    if production is not None:
        assigned = production.get("output")
        if assigned and spec and assigned != spec:
            raise ValueError("Local specification differs from the assignment")
        spec = assigned or spec
    if master and spec is None:
        raise ValueError("Run init or pass --spec before checking the master")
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
    if spec is not None:
        verify_output(video, spec, preview=not master)
    audio = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-xerror', '-nostdin', '-i', str(video.resolve()),
        '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-',
    ])
    if not audio.strip(b'\x00'):
        raise ValueError('Silent preview audio')

    voice = reference(video, clip, alignment)
    if require_voice and voice['status'] != 'verified':
        raise ValueError("Need the original voice.wav, render or assembly receipt and checked cues")
    data = dict(title=title, video=clip, cover=picture['sha256'], supporting=[file_id(p) for p in inputs],
                voice=voice, checkedCues=voice.get('checkedCues'))
    if spec is not None:
        data.update(output=spec, master=master)
    if production is not None:
        data['assignment'] = assignment(production)
        if not text_script(production) and any(
                r['reviewer'] == 'user' and r['phase'] == 'script' and r['verdict'] == 'approved'
                for r in production.get('reviews', [])):
            data['reviewedParts'] = len(production.get('storyboard', {}).get('beats', []))
    data['hash'] = digest(data)
    return data


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='action', required=True)
    init = sub.add_parser('init', help='Set the delivery format before composing the film')
    init.add_argument('--aspect', choices=['16:9', '9:16'])
    init.add_argument('--resolution', type=str.lower, choices=['1080p', '4k'])
    init.add_argument('--fps', type=int, choices=[30, 60])
    init.add_argument('--from-production', type=Path, help='Read production_get or its production object')
    init.add_argument('--renderer', choices=['python', 'pa-media'], default='python')
    init.add_argument('-o', '--output', type=Path, default=Path('output.json'))
    sub.add_parser('pack').add_argument('target', type=Path)
    sub.add_parser('inspect').add_argument('clips', nargs='*', type=Path)
    restore = sub.add_parser('join', help='Verify and reassemble a local delivery')
    restore.add_argument('directory', type=Path)
    restore.add_argument('-o', '--output', type=Path, required=True)
    send = sub.add_parser('submit', help='Send a checked delivery to the assigned room for private review')
    send.add_argument('directory', type=Path)
    send.add_argument('--from-production', type=Path, required=True)
    send.add_argument('--review', type=Path, required=True, help='Agent review of this exact delivery')
    send.add_argument('--private-url', help='Link of the private upload, for the final review of a scheduled video')
    check = sub.add_parser('review')
    check.add_argument('--from-production', type=Path, help='Bind delivery to the assigned desk, resident and project revision')
    check.add_argument('video', type=Path)
    check.add_argument('cover', type=Path)
    check.add_argument('title')
    check.add_argument('--delivery', type=Path, help='Make a local, size-checked set of review clips')
    check.add_argument('--alignment', type=Path)
    check.add_argument('--require-voice', action='store_true', help='Require a pinned, cue-checked original voice track')
    check.add_argument('--input', type=Path, action='append', default=[])
    check.add_argument('--spec', type=Path, help='Delivery settings, defaults to output.json when present')
    check.add_argument('--master', action='store_true', help='Require the exact final dimensions and frame rate')
    args = parser.parse_args()
    try:
        if args.action == 'pack':
            pack(args.target)
            sys.exit(0)
        if args.action == 'init':
            result = initialize(args)
        elif args.action == 'submit':
            room = Room(os.environ.get('PA_CAFE_PRODUCTION_LINK', ''))
            result = submit(args.directory, read_production(args.from_production), json.loads(args.review.read_text()), room,
                            args.private_url)
        elif args.action == 'join':
            result = join(args.directory, args.output)
        elif args.action == 'inspect':
            result = inventory(args.clips)
        else:
            path = args.spec or Path('output.json')
            spec = read_output(path) if args.spec or path.exists() else None
            result = review(args.video, args.cover, args.title, args.alignment, args.input, spec=spec, master=args.master,
                            require_voice=args.require_voice,
                            production=read_production(args.from_production) if args.from_production else None)
            if args.delivery:
                result = package(args.video, args.cover, result, args.delivery)
    except (KeyError, TypeError, AttributeError, IndexError):
        parser.error("Unexpected media, manifest or room response. Check the inputs and tools.")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False, indent=2))
