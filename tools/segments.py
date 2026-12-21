import hashlib
import json
import os
import shutil
import subprocess
from bisect import bisect_left, bisect_right
from fractions import Fraction
from itertools import accumulate
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import NamedTuple

from .footage import file_id


LIMIT = 10 * 1024 * 1024
MAX_PARTS = 120
FFMPEG = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-copyts"]
MAP = ["-map", "0:v:0", "-map", "0:a:0", "-c", "copy"]
MP4 = ["-map_metadata", "-1", "-map_chapters", "-1", "-avoid_negative_ts", "disabled",
       "-movie_timescale", "1000000", "-movflags", "+faststart"]


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, allow_nan=False).encode()).hexdigest()


class Boundary(NamedTuple):
    us: int
    video: int
    audio: int
    size: int


def probe(path):
    result = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_data_hash", "sha256", "-show_entries",
        "format=format_name:stream=index,codec_name,time_base,start_pts,duration_ts,extradata_hash:"
        "packet=stream_index,pts,dts,duration,flags,size,data_hash", "-of", "json", str(path.resolve())
    ]))
    streams = {s["codec_name"]: s for s in result["streams"]}
    if "mp4" not in result["format"]["format_name"] or len(result["streams"]) != 2 or streams.keys() != {"h264", "aac"}:
        raise ValueError("Delivery needs an MP4 with one H.264 video and one AAC audio track")
    tracks = {}
    sizes = []
    packets = []
    for codec in ("h264", "aac"):
        stream = streams[codec]
        items = [p for p in result["packets"] if p["stream_index"] == stream["index"]]
        if not items or "K" not in items[0]["flags"]:
            raise ValueError("Expected a complete track starting with a keyframe")
        details = {key: value for key, value in stream.items() if key != "index"}
        checksum = hashlib.sha256(json.dumps(details, sort_keys=True).encode())
        for p in items:
            record = [p[k] for k in ("pts", "dts", "duration", "flags", "data_hash")]
            checksum.update(json.dumps([*record, p.get("side_data_list")], sort_keys=True).encode())
        tracks[codec] = dict(packets=len(items), sha256=checksum.hexdigest())
        sizes.append(list(accumulate((int(p["size"]) + 12 for p in items), initial=0)))
        packets.append(items)
    video, audio = packets
    vt, at = (Fraction(streams[c]["time_base"]) for c in ("h264", "aac"))
    times = [p["pts"] for p in audio]
    boundaries = [Boundary(0, 0, 0, 0)]
    for i, frame in enumerate(video):
        if i and "K" in frame["flags"]:
            time = frame["pts"] * vt
            j = bisect_left(times, time / at)
            boundaries.append(Boundary(round(time * 1000000), i, j, sizes[0][i] + sizes[1][j]))
    end = max((s["start_pts"] + s["duration_ts"]) * Fraction(s["time_base"]) for s in streams.values())
    boundaries.append(Boundary(round(end * 1000000), len(video), len(audio), sum(s[-1] for s in sizes)))
    return tracks, boundaries, at


def plan(boundaries, limit):
    sizes = [b.size for b in boundaries]
    cuts = [0]
    while cuts[-1] < len(sizes) - 1:
        first = cuts[-1]
        target = sizes[first] + limit - min(limit // 40, 65536)
        cuts.append(max(first + 1, bisect_right(sizes, target) - 1))
    return cuts


def split(movie, folder, limit, reviewed_parts):
    tracks, boundaries, audio_tick = probe(movie)
    fits = movie.stat().st_size <= limit
    cuts = [0, len(boundaries) - 1] if fits else plan(boundaries, limit)
    if reviewed_parts and not 1 <= reviewed_parts <= MAX_PARTS:
        raise ValueError("Invalid approved part count")
    while len(cuts) - 1 < reviewed_parts:
        left, right = max(zip(cuts, cuts[1:]), key=lambda pair: pair[1] - pair[0])
        if right - left < 2:
            raise ValueError("Add keyframes to keep the approved number of parts")
        cuts.insert(cuts.index(right), (left + right) // 2)
    single = fits and len(cuts) == 2

    def keep(first, end):
        return f"noise=amount=0:drop='lt(n,{first})+gte(n,{end})'"

    while True:
        if reviewed_parts and len(cuts) - 1 != reviewed_parts:
            raise ValueError("The approved part count would overflow. Make a smaller review copy.")
        if len(cuts) - 1 > MAX_PARTS:
            raise ValueError("More than 120 parts. Prepare a smaller preview.")
        parts = []
        command = FFMPEG + ["-i", str(movie.resolve())]
        for index, (left, right) in enumerate(zip(cuts, cuts[1:]), 1):
            a, b = boundaries[left], boundaries[right]
            path = folder / f"part-{index:03d}.mp4"
            preroll = min(2, a.audio)
            parts.append(dict(name=path.name, startUs=a.us, durationUs=b.us - a.us, frames=b.video - a.video,
                              audioPackets=b.audio - a.audio + preroll, preroll=preroll))
            if single:
                shutil.copyfile(movie, path)
                break
            audio = keep(a.audio - preroll, b.audio)
            if right != cuts[-1]:
                stop = round(Fraction(b.us, 1000000) / audio_tick)
                audio += f",setts=duration='min(DURATION,{stop}-PTS)'"
            command += MAP + ["-bsf:v", keep(a.video, b.video), "-bsf:a", audio,
                              "-output_ts_offset", f"{-a.us / 1e6:.6f}", *MP4, str(path)]
        if not single:
            subprocess.run(command, check=True)
        retry = []
        for i, part in enumerate(parts):
            path = folder / part["name"]
            size = path.stat().st_size
            if size > limit:
                if cuts[i + 1] == cuts[i] + 1:
                    raise ValueError("A single keyframe interval exceeds the upload limit. Use more frequent keyframes.")
                retry.append(cuts[i + 1] - 1)
            part.update(size=size, sha256=file_id(path))
        if not retry:
            return tracks, parts
        for part in parts:
            (folder / part["name"]).unlink()
        cuts = sorted(cuts + retry)


def restore(folder, parts, output):
    if len(parts) == 1:
        shutil.copyfile(folder / parts[0]["name"], output)
        return
    count = 0
    drops = []
    playlist = []
    for part in parts:
        playlist.extend((f"file {part['name']}", f"duration {part['durationUs'] / 1e6:.6f}"))
        if part["preroll"]:
            drops.append(f"between(n,{count},{count + part['preroll'] - 1})")
        count += part["audioPackets"]
    with TemporaryDirectory(dir=output.parent) as tmp:
        for part in parts:
            source, target = folder / part["name"], Path(tmp) / part["name"]
            try:
                os.link(source, target)
            except OSError:
                shutil.copyfile(source, target)
        index = Path(tmp) / "parts.ffconcat"
        index.write_text("\n".join(playlist) + "\n")
        filters = ["-bsf:a", "noise=amount=0:drop='" + "+".join(drops) + "'"] if drops else []
        subprocess.run(FFMPEG + ["-auto_convert", "0", "-f", "concat", "-safe", "1", "-i", str(index),
                                 *MAP, *filters, *MP4, str(output)], check=True)


def package(movie, cover, review, target, *, limit=LIMIT):
    if not 0 < limit <= LIMIT:
        raise ValueError("Invalid upload limit")
    if target.exists() or target.is_symlink():
        raise FileExistsError("Choose a new delivery directory")
    target.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=target.parent) as tmp:
        folder = Path(tmp) / "delivery"
        folder.mkdir()
        with cover.open("rb") as image:
            artwork = "cover.png" if image.read(8) == b"\x89PNG\r\n\x1a\n" else "cover.jpg"
        shutil.copyfile(cover, folder / artwork)
        if (folder / artwork).stat().st_size > limit:
            raise ValueError("Thumbnail exceeds the upload limit")
        tracks, parts = split(movie, folder, limit, review.get("reviewedParts", 0))
        if file_id(movie) != review["video"]["sha256"] or file_id(folder / artwork) != review["cover"]:
            raise ValueError("Film or thumbnail changed since review")
        if len(parts) > 1:
            check = Path(tmp) / "roundtrip.mp4"
            restore(folder, parts, check)
            if probe(check)[0] != tracks:
                raise ValueError("Reassembled packet contents or timing differ from the reviewed film")
        data = dict(version=1, review=review, cover=artwork, tracks=tracks, parts=parts)
        data["hash"] = digest(data)
        (folder / "delivery.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        folder.rename(target)
    return data


def read_delivery(folder):
    data = json.loads((folder / "delivery.json").read_text())
    identity = data.pop("hash")
    if data["version"] != 1 or digest(data) != identity:
        raise ValueError("Delivery manifest changed")
    data["hash"] = identity
    if data["cover"] not in ("cover.png", "cover.jpg") or not 1 <= len(data["parts"]) <= MAX_PARTS:
        raise ValueError("Invalid delivery contents")
    cover = folder / data["cover"]
    if cover.is_symlink() or cover.stat().st_size > LIMIT or file_id(cover) != data["review"]["cover"]:
        raise ValueError("Thumbnail changed")
    time = 0
    total_frames = total_audio = 0
    for i, part in enumerate(data["parts"], 1):
        path = folder / f"part-{i:03d}.mp4"
        if (path.name != part["name"] or part["startUs"] != time or not 0 < part["durationUs"] <= 3600_000_000
                or not 0 <= part["preroll"] <= 2 or part["frames"] < 1 or part["audioPackets"] <= part["preroll"]
                or not 0 < part["size"] <= LIMIT or path.is_symlink() or path.stat().st_size != part["size"]
                or file_id(path) != part["sha256"]):
            raise ValueError(f"Invalid or modified part {i}")
        time += part["durationUs"]
        total_frames += part["frames"]
        total_audio += part["audioPackets"] - part["preroll"]
    if total_frames != data["tracks"]["h264"]["packets"] or total_audio != data["tracks"]["aac"]["packets"]:
        raise ValueError("Incomplete delivery")
    return data


def join(folder, output):
    data = read_delivery(folder)
    if output.exists() or output.is_symlink():
        raise FileExistsError("Choose a new output file")
    with TemporaryDirectory(dir=output.parent) as tmp:
        movie = Path(tmp) / "joined.mp4"
        restore(folder, data["parts"], movie)
        if probe(movie)[0] != data["tracks"]:
            raise ValueError("Reassembled packet contents or timing differ from the reviewed film")
        os.link(movie, output)
    return dict(hash=data["hash"], sha256=file_id(output), tracks=data["tracks"])
