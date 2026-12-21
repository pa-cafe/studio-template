import json
import re

from .footage import file_id


def reference(video, clip, folder=None):
    native = video.with_name("manifest.json")
    edit = {}
    if video.name == "revision.mp4" and native.is_file():
        edit = json.loads(native.read_text())
        if edit.get("sha256") != clip["sha256"] or edit.get("cues_sha256") != file_id(video.with_name("cues.json")):
            raise ValueError("Revision or edited cues do not match the render manifest")
    local = folder is None
    if local and video.with_name("narration.json").exists():
        folder = video.parent
    record = {}
    result = {"status": "missing"}
    if folder is not None and (folder / "narration.json").exists():
        receipt = folder / "narration.json"
        record = json.loads(receipt.read_text())
        if not record.get("takes") or not record.get("voice_sha256"):
            raise ValueError("Incomplete assembly receipt")
        if any(take["sha256"] == clip["sha256"] for take in record["takes"]):
            raise ValueError("The reviewed movie cannot be its own narration reference")
        if record.get("cues_sha256") != file_id(folder / "cues.json"):
            raise ValueError("Original cues changed after assembly")
        result.update(narrationSha256=file_id(receipt), takes=len(record["takes"]))
    pinned = edit.get("voice_sha256") or record.get("voice_sha256")
    if pinned is not None:
        if not re.fullmatch("[0-9a-f]{64}", pinned):
            raise ValueError("Invalid voice digest")
        result.update(status="referenced", sha256=pinned)
    if folder is None or (local and not (folder / "voice.wav").is_file()):
        return result

    from .check import audit_audio
    voice = folder / "voice.wav"
    original = file_id(voice)
    if original == clip["sha256"]:
        raise ValueError("The reviewed movie cannot be its own narration reference")
    if any(source.get("voice_sha256", original) != original for source in (edit, record)):
        raise ValueError("Original voice.wav does not match the recorded digest")
    captions = video.parent if edit else folder
    cues, srt = file_id(captions / "cues.json"), file_id(captions / "captions.srt")
    measured = audit_audio(captions, video, clip["fps"], voice=voice)
    if (original, cues, srt, clip["sha256"]) != (
        file_id(voice), file_id(captions / "cues.json"), file_id(captions / "captions.srt"), file_id(video)
    ):
        raise ValueError("Inputs changed during voice check")
    result.update(status="verified" if pinned else "matched", sha256=original, cuesSha256=cues,
                  srtSha256=srt, checkedCues=len(measured),
                  maxOffsetMs=max(abs(c["offsetMs"]) for c in measured),
                  minCorrelation=min(c["correlation"] for c in measured))
    return result
