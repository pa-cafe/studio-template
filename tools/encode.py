import argparse
import json
import subprocess
from fractions import Fraction
from pathlib import Path


PROFILES = {
    "preview": ((1280, 720), 24),
    "release": ((1920, 1080), 30),
    "release60": ((1920, 1080), 60),
    "4k": ((3840, 2160), 30),
    "4k60": ((3840, 2160), 60),
}


def output_spec(profile="release", *, portrait=False):
    size, fps = PROFILES[profile]
    return (size[::-1] if portrait else size), fps


def verify_output(path, profile="release", *, portrait=False):
    size, fps = output_spec(profile, portrait=portrait)
    streams = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)
    ]))["streams"]
    video = [s for s in streams if s["codec_type"] == "video"]
    if len(video) != 1 or not any(s["codec_type"] == "audio" for s in streams):
        raise ValueError(f"{path}: expected one video and an audio track")
    v = video[0]
    actual = v["width"], v["height"]
    rotated = any(item.get("rotation", 0) % 360 for item in v.get("side_data_list", []))
    if actual != size or rotated or any(Fraction(v[k]) != fps for k in ("avg_frame_rate", "r_frame_rate")):
        raise ValueError(f"{path}: {profile} needs {size} at {fps} fps, got {actual} at {v['avg_frame_rate']}")
    return {"profile": profile, "width": actual[0], "height": actual[1], "fps": fps}


def encode(path, frames, size, fps, audio=None, *, copy_audio=False, profile=None):
    if profile is not None and (size, fps) != output_spec(profile, portrait=size[1] > size[0]):
        raise ValueError(f"{profile} requires output_spec dimensions and fps")
    w, h = size
    if copy_audio and audio is None:
        raise ValueError("No audio track to copy")
    audio_args = ["-an"]
    if audio is not None:
        audio_args = ["-c:a", "copy"] if copy_audio else ["-c:a", "aac", "-b:a", "192k"]
    tmp = path.with_suffix(".partial.mp4")
    cmd = [
        "ffmpeg",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{w}x{h}",
        "-r",
        str(fps),
        "-i",
        "-",
        *(["-i", str(audio)] if audio is not None else []),
        "-map",
        "0:v:0",
        *(["-map", "1:a:0"] if audio is not None else []),
        "-c:v",
        "libx264",
        "-threads",
        "5",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        *audio_args,
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    try:
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
            count = 0
            for count, frame in enumerate(frames, 1):
                if frame.mode != "RGB" or frame.size != size:
                    raise ValueError(f"Unexpected frame: {frame.mode} {frame.size}")
                proc.stdin.write(frame.tobytes())
        if not count:
            raise ValueError("No frames to encode")
        if proc.returncode:
            raise RuntimeError("FFmpeg failed")
        if profile:
            verify_output(tmp, profile, portrait=size[1] > size[0])
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("file", type=Path)
    parser.add_argument("--profile", choices=PROFILES, default="release")
    parser.add_argument("--portrait", action="store_true")
    args = parser.parse_args()
    print(json.dumps(verify_output(args.file, args.profile, portrait=args.portrait)))
