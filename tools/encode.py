import subprocess


def encode(path, frames, size, fps, audio=None, *, copy_audio=False):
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
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
