import hashlib
from http.client import HTTPConnection, HTTPSConnection, HTTPException
import json
import os
import re
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from .segments import LIMIT, digest, read_delivery


UPLOAD = "private-upload"


def read_production(path):
    data = json.loads(path.read_text())
    if isinstance(data, dict) and "result" in data:
        data = data["result"]
    film = data.get("production", data) if isinstance(data, dict) else None
    if not isinstance(film, dict):
        raise ValueError("Expected production_get or a production object")
    return film


def text_script(film):
    """A storyboard of words alone. There is nothing to watch, so it fixes no part count for the cut."""
    beats = film.get("storyboard", {}).get("beats", [])
    return bool(beats) and all(b.get("narration") and not (b.get("clip") or b.get("frame") or b.get("play"))
                               for b in beats)


def assignment(film):
    keys = ("projectId", "taskId", "roomId", "furnitureId", "assigneeId", "revision")
    if not all(film.get(k) for k in keys):
        raise ValueError("Expected a complete assigned production")
    return digest({k: film.get(k) for k in (*keys, "output", "brand", "sourceIds")})


class Room:
    def __init__(self, link):
        url = urlsplit(link)
        route = re.fullmatch(r"/api/houses/([a-zA-Z0-9_-]+)/production-link/[a-f0-9]{48}", url.path)
        local = url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")
        if (not route or not url.hostname or url.username is not None or url.query or url.fragment
                or not (local or url.scheme == "https")):
            raise ValueError("Set PA_CAFE_PRODUCTION_LINK to the resident's private production link")
        self.url = url
        self.house = route[1]

    def request(self, method, path, mime, body):
        connection = HTTPSConnection if self.url.scheme == "https" else HTTPConnection
        client = connection(self.url.hostname, self.url.port, timeout=60)
        try:
            client.request(method, path, body, {"Content-Type": mime})
            response = client.getresponse()
            if response.status // 100 != 2:
                raise ValueError(f"Room rejected the transfer (HTTP {response.status})")
            return json.loads(response.read())
        except (OSError, HTTPException, json.JSONDecodeError):
            raise ValueError("Transfer interrupted. Retry with the same delivery and assignment.") from None
        finally:
            client.close()

    def call(self, operation, args):
        body = json.dumps(dict(operation=operation, args=args)).encode()
        answer = self.request("POST", self.url.path, "application/json", body)
        if not isinstance(answer.get("result"), dict):
            raise ValueError("Missing production result")
        return answer["result"]

    def upload(self, target, name, body):
        if not 0 < len(body) <= LIMIT:
            raise ValueError("Invalid attachment size")
        slot = self.call("attach", dict(name=name, size=len(body), review=target))["upload"]
        url = urlsplit(slot["url"])
        if (url.scheme != self.url.scheme or url.netloc != self.url.netloc or url.query or url.fragment
                or not re.fullmatch(rf"/api/houses/{self.house}/attachments/[a-f0-9]{{48}}", url.path)
                or slot["method"] != "PUT" or slot["maxBytes"] < len(body)):
            raise ValueError("Invalid private upload destination or limit")
        mime = {"mp4": "video/mp4", "png": "image/png", "jpg": "image/jpeg", "json": "application/json"}
        result = self.request("PUT", url.path, mime[name.rsplit(".", 1)[1]], body)
        if result.get("ok") is not True or not re.fullmatch("[a-f0-9]{48}", result.get("attachmentId", "")):
            raise ValueError("Missing attachment receipt")
        return result["attachmentId"]


def voice_note(voice, locale):
    count = voice.get("checkedCues", 0)
    status = voice["status"]
    if locale == "zh-TW":
        return {
            "missing": "未提供原始口播音軌，未核對逐句同步。",
            "referenced": "已有原始口播指紋，未提供音軌核對。",
            "matched": f"已用參考音軌核對 {count} 句，缺製作時的原音指紋。",
            "verified": f"原始口播指紋相符，已核對 {count} 句，最大偏移 {voice.get('maxOffsetMs')} 毫秒。",
        }[status]
    return {
        "missing": "No original narration provided. Cue alignment was not checked.",
        "referenced": "Original narration hash recorded. No track supplied for comparison.",
        "matched": f"Checked {count} cues against an unpinned reference.",
        "verified": f"Original narration matched. Checked {count} cues, max offset {voice.get('maxOffsetMs')} ms.",
    }[status]


def private_link(address):
    url = urlsplit(address)
    if (url.scheme != "https" or not url.hostname or url.username is not None or len(address) > 600
            or re.search(r"\s", address)):
        raise ValueError("Use the https link of the private upload")
    host = url.hostname.removeprefix("www.").removeprefix("m.")
    return dict(kind="youtube" if host in ("youtube.com", "youtu.be", "studio.youtube.com") else "preview-url",
                label=UPLOAD, url=address)


def check_review(data, evidence, film, private_url=None):
    if (not isinstance(evidence, dict) or set(evidence) != {"phase", "reviewer", "verdict", "hash", "evidence"} or
            evidence["reviewer"] != "agent" or evidence["verdict"] != "approved" or
            evidence["phase"] not in ("script", "visual") or evidence["hash"] != data["hash"] or
            not isinstance(evidence["evidence"], str) or not 0 < len(evidence["evidence"].strip()) <= 2000):
        raise ValueError("Supply an agent review with evidence for this delivery hash")
    final = evidence["phase"] == "visual"
    uploaded = bool(film.get("scheduled")) and final
    if uploaded != (private_url is not None):
        raise ValueError("Pass --private-url for the final review of a scheduled video, and only then")
    if uploaded:
        private_link(private_url)
    owner = [r["phase"] for r in film["reviews"] if r["reviewer"] == "user" and r["verdict"] == "approved"]
    if (film.get("waiting") or film.get("starter") or film.get("shoot")
            or film.get("replayClip") or film.get("series") == "bw-minimax" or "visual" in owner
            or film["stage"] in ("packaged", "visual-approved")
            or (film["stage"] == "uploaded" and not uploaded)
            or film.get("gates", {}).get("final" if final else "script") is False
            or final != ("script" in owner or film.get("gates", {}).get("script") is False)):
        raise ValueError("This project is not open for this private review")
    old = film.get("storyboard", {}).get("beats", [])
    if old and not (final and text_script(film)) and (
            any(b.get("title") or b.get("narration") or b.get("play") or b.get("frame")
                or b["id"] != f"part-{i:03d}" for i, b in enumerate(old, 1))
            or (final and len(old) != len(data["parts"]))):
        raise ValueError("Keep the reviewed storyboard. Do not replace its script or change its structure.")
    if not 0 < len(data["review"]["title"].strip()) <= 100:
        raise ValueError("The review title must fit in 100 characters")
    if len(kept(film)) + 1 + uploaded > 40:
        raise ValueError("No room for the delivery receipt in this project")
    return "final" if final else "script"


def is_manifest(artifact):
    return artifact["kind"] == "review" and artifact["label"] == "delivery.json"


def kept(film):
    return [{k: v for k, v in a.items() if k != "file"} for a in film["artifacts"]
            if not is_manifest(a) and a["label"] != UPLOAD]


def submit(folder, film, evidence, room, private_url=None):
    data = read_delivery(folder)
    qa = data["review"]
    if qa.get("assignment") != assignment(film):
        raise ValueError("Review this cut with --from-production for this assignment first")
    gate = check_review(data, evidence, film, private_url)
    # The room takes a scheduled video's final review only as a private upload.
    link = private_link(private_url) if private_url is not None else None
    stage = "uploaded" if link else "visuals"
    target = dict(projectId=film["projectId"], expectedRevision=film["revision"])
    receipt = folder / ".uploads.json"
    key = digest([room.url.scheme, room.url.netloc, room.house, data["hash"]])
    saved = json.loads(receipt.read_text()) if receipt.exists() else {"id": key, "files": {}}
    if saved["id"] != key:
        raise ValueError("The existing upload receipt belongs to another destination")
    files = saved["files"]
    names = [p["name"] for p in data["parts"]]
    if any(not re.fullmatch("[0-9a-f]{48}", value) for value in files.values()):
        raise ValueError("Invalid stored upload receipt")

    def confirmed(result):
        board = result.get("storyboard") or {}
        if (result["revision"] != film["revision"] + 1 or result.get("waiting") != gate
                or result.get("stage") != stage or not result.get("publish")
                or any(result.get(k) != film[k] for k in ("projectId", "taskId", "furnitureId", "roomId", "assigneeId"))
                or board.get("hash") != data["hash"] or result["publish"]["thumbnail"] != files.get(data["cover"])
                or result["publish"]["title"] != qa["title"] or not any(
                    is_manifest(a) and a.get("attachmentId") == files.get("delivery.json") for a in result["artifacts"])
                or (link and (result.get("privacy") != "private" or not any(
                    all(a.get(k) == v for k, v in link.items()) for a in result["artifacts"])))
                or not any(all(r.get(k) == v for k, v in evidence.items()) for r in result["reviews"])
                or [b.get("clip") for b in board["beats"]] != [files.get(name) for name in names]):
            raise ValueError("Assignment or revision changed. Read the project again.")
        return dict(revision=result["revision"], waiting=gate, clips=len(names), hash=data["hash"])

    current = room.call("production_get", {"projectId": film["projectId"]})["production"]
    if assignment(current) != qa["assignment"]:
        return confirmed(current)
    check_review(data, evidence, current, private_url)

    def send(name, body):
        if name not in files:
            files[name] = room.upload(target, name, body)
            with NamedTemporaryFile("w", dir=folder, delete=False) as output:
                json.dump(saved, output)
            os.replace(output.name, receipt)
        return files[name]

    def upload(name, expected):
        path = folder / name
        if path.is_symlink() or path.stat().st_size > LIMIT:
            raise ValueError("Invalid local attachment")
        body = path.read_bytes()
        if hashlib.sha256(body).hexdigest() != expected:
            raise ValueError("Delivery changed during upload")
        return send(name, body)

    beats = [dict(id=p["name"][:-4], seconds=p["durationUs"] / 1e6, clip=upload(p["name"], p["sha256"]))
             for p in data["parts"]]
    thumbnail = upload(data["cover"], qa["cover"])
    manifest = send("delivery.json", (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode())
    publish = {k: v for k, v in current.get("publish", {}).items() if k != "thumbnailFile"}
    publish.update(title=qa["title"], thumbnail=thumbnail)
    artifacts = [*([link] if link else []), *kept(current)]
    note = voice_note(qa["voice"], current.get("locale"))
    artifacts.append(dict(kind="review", label="delivery.json", attachmentId=manifest, note=note))
    report = dict(**target, stage=stage, waiting=gate, storyboard=dict(hash=data["hash"], beats=beats),
                  publish=publish, reviews=[evidence], artifacts=artifacts)
    if link:
        report["privacy"] = "private"
    report["requestId"] = "review-" + digest(report)
    return confirmed(room.call("production_report", report)["production"])
