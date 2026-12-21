import argparse
import hashlib
import json
import sys
import wave
from pathlib import Path

from tools.local_model import Mac, main, require_guard


def digest(data):
    return hashlib.sha256(data).hexdigest()


def complete(path):
    try:
        with wave.open(str(path)) as wav:
            n = wav.getnframes()
            return (wav.getnchannels() == 1 and wav.getsampwidth() == 2
                    and wav.getframerate() == 24000 and n > 2400
                    and len(wav.readframes(n)) == 2 * n)
    except (OSError, EOFError, wave.Error):
        return False


def plan(profile, script, output):
    data = json.loads(profile.read_text())
    opts = data["profiles"][data["defaultProfile"]]
    if opts["runtime"] != "mlx":
        raise ValueError("expected local MLX profile")
    audio = profile.parent / opts["referenceAudio"]
    transcript = (profile.parent / opts["referenceTextFile"]).read_text().strip()
    version = digest(json.dumps([opts, digest(audio.read_bytes()), transcript,
                                digest(Path(__file__).read_bytes())], sort_keys=True).encode())
    folder = output / version
    lines = dict.fromkeys(line.strip() for line in script.read_text().splitlines()
                          if line.strip() and not line.lstrip().startswith("#"))
    if not lines or any(len(line) > 48 for line in lines):
        raise ValueError("provide one short utterance per line (1–48 characters)")
    return opts, audio, transcript, folder, {s: folder / (digest(s.encode()) + ".wav") for s in lines}


def worker():
    require_guard()
    opts, audio, transcript, folder, jobs = plan(*map(Path, sys.argv[1:]))
    pending = [(s, p) for s, p in jobs.items() if not complete(p)]
    if not pending:
        return
    import mlx.core as mx
    import soundfile as sf
    import numpy as np
    from mlx_audio.tts.utils import load_model
    from opencc import OpenCC

    mx.set_memory_limit(Mac().limit * 2 // 3)
    mx.set_cache_limit(128 * 1024**2)
    model = load_model(opts["modelId"])
    simplify = OpenCC("t2s") if opts.get("simplifyTraditionalChineseForSynthesis") else None
    folder.mkdir(parents=True, exist_ok=True)
    for line, target in pending[:4]:
        text = line
        for key, replacement in opts.get("spokenReplacements", {}).items():
            text = text.replace(key, replacement)
        result, = model.generate(text=simplify.convert(text) if simplify else text,
                                 ref_audio=str(audio), ref_text=transcript,
                                 lang_code=opts.get("language", "Chinese"), max_tokens=192,
                                 temperature=opts.get("temperature", 0.9),
                                 repetition_penalty=opts.get("repetitionPenalty", 1.05))
        tmp = target.with_suffix(".partial.wav")
        sf.write(tmp, np.asarray(result.audio).reshape(-1), result.sample_rate, subtype="PCM_16")
        if not complete(tmp):
            raise ValueError("invalid speech output")
        tmp.replace(target)
        del result
        mx.clear_cache()


def narrate(profile, script, output):
    _, _, _, folder, jobs = plan(profile, script, output)
    pending = [p for p in jobs.values() if not complete(p)]
    while pending:
        status = main(["-c", "from tools.qwen import worker; worker()",
                       str(profile), str(script), str(output)])
        if status:
            return status
        if not complete(pending[0]):
            raise RuntimeError("inputs changed or worker made no progress")
        pending = [p for p in pending if not complete(p)]
    print(folder)
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("profile", type=Path)
    parser.add_argument("script", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    sys.exit(narrate(args.profile, args.script, args.output))
