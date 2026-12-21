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


def read_output(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Expected an output specification")
    output_spec(data)
    return data


def output_spec(profile="release", *, portrait=False):
    if isinstance(profile, dict):
        if (set(profile) != {"aspect", "resolution", "fps"} or profile["aspect"] not in ("16:9", "9:16")
                or profile["resolution"] not in ("1080p", "4k") or type(profile["fps"]) is not int
                or profile["fps"] not in (30, 60)):
            raise ValueError("Expected aspect 16:9 or 9:16, resolution 1080p or 4k, fps 30 or 60")
        portrait = profile["aspect"] == "9:16"
        name = "release" if profile["resolution"] == "1080p" else "4k"
        profile = name + ("60" if profile["fps"] == 60 else "")
    size, fps = PROFILES[profile]
    return (size[::-1] if portrait else size), fps


def verify_output(path, profile="release", *, portrait=False, preview=False):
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
    if rotated or v.get("sample_aspect_ratio", "1:1") not in ("1:1", "N/A"):
        raise ValueError(f"{path}: expected square pixels without display rotation")
    if preview:
        if actual[0] * size[1] != actual[1] * size[0]:
            raise ValueError("Preview aspect does not match the assigned output")
        return
    if actual != size or any(Fraction(v[k]) != fps for k in ("avg_frame_rate", "r_frame_rate")):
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
    parser.add_argument("--profile", choices=PROFILES)
    parser.add_argument("--portrait", action="store_true")
    parser.add_argument("--spec", type=Path, help="Verify against an initialized output.json")
    args = parser.parse_args()
    if args.spec and (args.profile or args.portrait):
        parser.error("Choose a specification or a manual profile")
    try:
        path = args.spec or Path("output.json")
        use_file = args.spec or (not args.profile and not args.portrait and path.exists())
        profile = read_output(path) if use_file else args.profile or "release"
        print(json.dumps(verify_output(args.file, profile, portrait=args.portrait)))
    except (OSError, ValueError) as error:
        parser.error(str(error))
