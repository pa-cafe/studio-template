import json
from hashlib import sha256

from .footage import file_id


def review_draft(beats, previews, supporting):
    identity = {
        "beats": beats,
        "previews": {label: file_id(path) for label, path in previews.items()},
        "inputs": {label: file_id(path) for label, path in supporting.items()},
    }
    revision = sha256(json.dumps(identity, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return {
        "stage": "visuals",
        "waiting": "script",
        "storyboard": {"hash": revision, "beats": beats},
        "artifacts": [
            {
                "kind": "preview",
                "label": label,
                "keptLocal": True,
                "note": "僅供本機檢視，尚未上傳。SHA-256 " + checksum,
            }
            for label, checksum in identity["previews"].items()
        ],
    }
