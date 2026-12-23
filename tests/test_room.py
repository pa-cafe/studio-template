import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

from tools.resident import review
from tools.room import Room, submit
from tools.segments import package
from test_segments import movie


LINK = "https://example.invalid/api/houses/test/production-link/" + "a" * 48


class Desk(Room):
    def __init__(self, film):
        super().__init__(LINK)
        self.film = film
        self.files = {}
        self.reports = []
        self.stop = None

    def upload(self, target, name, body):
        if target != dict(projectId=self.film["projectId"], expectedRevision=self.film["revision"]):
            raise AssertionError("Unexpected target")
        if self.stop == name:
            raise InterruptedError
        if name in self.files:
            raise AssertionError("Duplicate transfer")
        self.files[name] = body
        return f"{len(self.files):048x}"

    def call(self, operation, args):
        if operation == "production_report":
            self.reports.append(args)
            self.film = dict(self.film, **args, revision=self.film["revision"] + 1)
            if self.stop == operation:
                raise InterruptedError
        elif operation != "production_get":
            raise AssertionError(operation)
        return {"production": self.film}


class Submission(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.movie = self.root / "cut.mp4"
        self.cover = self.root / "private.png"
        self.film = dict(projectId="assignment", roomId="room", assigneeId="editor", taskId="work",
                         furnitureId="desk", revision=1, reviews=[], artifacts=[], stage="assigned",
                         publish={"description": "Keep me"}, brand={"sha256": "0" * 64},
                         output={"aspect": "16:9", "resolution": "1080p", "fps": 30})
        movie(self.movie, rate="30", audio=48000)
        Image.new("RGB", (1280, 720)).save(self.cover)
        self.folder = self.root / "clips"
        self.desk = Desk(self.film.copy())
        self.data = self.prepare(self.film, self.folder)
        self.proof = dict(reviewer="agent", phase="script", verdict="approved", hash=self.data["hash"], evidence="At 00:02")

    def prepare(self, film, folder):
        qa = review(self.movie, self.cover, "Film", production=film)
        return package(self.movie, self.cover, qa, folder, limit=80000)

    def test_partial_upload_and_lost_report_resume_at_exact_receipts(self):
        self.desk.stop = "part-002.mp4"
        with self.assertRaises(InterruptedError):
            submit(self.folder, self.film, self.proof, self.desk)
        self.assertEqual(list(self.desk.files), ["part-001.mp4"])
        self.assertEqual(self.desk.reports, [])
        self.desk.stop = "production_report"
        with self.assertRaises(InterruptedError):
            submit(self.folder, self.film, self.proof, self.desk)
        receipt = submit(self.folder, self.film, self.proof, self.desk)
        self.assertEqual(receipt["waiting"], "script")
        self.assertEqual(len(self.desk.reports), 1)
        with self.assertRaises(ValueError):
            submit(self.folder, self.film, dict(self.proof, evidence="Different"), self.desk)
        report = self.desk.reports[0]
        self.assertEqual(report["stage"], "visuals")
        self.assertEqual(report["reviews"], [self.proof])
        self.assertEqual(report["publish"]["description"], "Keep me")
        self.assertEqual(report["publish"]["title"], "Film")
        self.assertEqual([p["id"] for p in report["storyboard"]["beats"]],
                         [p["name"][:-4] for p in self.data["parts"]])
        self.assertEqual(list(self.desk.files), [p["name"] for p in self.data["parts"]] + ["cover.png", "delivery.json"])
        self.assertEqual(json.loads(self.desk.files["delivery.json"]), self.data)
        self.assertNotIn(self.film["assigneeId"], self.desk.files["delivery.json"].decode())
        self.assertNotIn("projectId", self.desk.files["delivery.json"].decode())
        self.assertNotIn(LINK, (self.folder / ".uploads.json").read_text())

    def test_fail_closed_before_any_upload(self):
        for changes in [dict(hash="wrong"), dict(evidence="  "), dict(reviewer="user"), dict(phase="visual"),
                        dict(verdict="needs-work"), dict(extra=True)]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                submit(self.folder, self.film, {**self.proof, **changes}, self.desk)
        for key in ("projectId", "roomId", "assigneeId", "taskId", "furnitureId", "revision", "output", "brand"):
            self.desk.film = {**self.film, key: 2}
            with self.subTest(key=key), self.assertRaises(ValueError):
                submit(self.folder, self.film, self.proof, self.desk)
        for changes in [dict(waiting="script"), dict(scheduled=True, starter={"id": "x"}), dict(stage="uploaded"),
                        dict(shoot={"mode": "mixed"}),
                        dict(storyboard={"beats": [{"id": "opening", "narration": "Keep this"}]})]:
            self.desk.film = {**self.film, **changes}
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                submit(self.folder, self.film, self.proof, self.desk)
        self.assertEqual(self.desk.files, {})

    def test_visual_submission_preserves_the_approved_script_and_stops_before_export(self):
        submit(self.folder, self.film, self.proof, self.desk)
        approved = dict(self.desk.film, stage="script-approved", revision=3, waiting=None, reviews=[
            self.proof, dict(reviewer="user", phase="script", verdict="approved", hash=self.data["hash"])
        ])
        folder = self.root / "visual"
        qa = review(self.movie, self.cover, "Film", production=approved)
        data = package(self.movie, self.cover, qa, folder)
        self.assertGreater(len(data["parts"]), 1)
        self.assertEqual(len(data["parts"]), len(self.data["parts"]))
        desk = Desk(approved)
        proof = dict(self.proof, phase="visual", hash=data["hash"])
        result = submit(folder, approved, proof, desk)
        self.assertEqual(result["waiting"], "final")
        self.assertEqual(desk.reports[0]["stage"], "visuals")
        self.assertEqual(desk.reports[0]["reviews"], [proof])
        self.assertNotIn("privacy", desk.reports[0])

    def test_first_cut_follows_an_approved_text_script(self):
        words = {"beats": [{"id": "hook", "title": "Hook", "narration": "Beans cost more."}]}
        film = dict(self.film, stage="script-approved", revision=3, storyboard=words,
                    reviews=[dict(reviewer="user", phase="script", verdict="approved")])
        folder = self.root / "text"
        data = self.prepare(film, folder)
        proof = dict(self.proof, phase="visual", hash=data["hash"])
        for beat in (dict(words["beats"][0], clip="b" * 48), dict(id="hook", title="Hook", frame="b" * 48)):
            changed = dict(film, storyboard={"beats": [beat]})
            with self.subTest(beat=beat), self.assertRaises(ValueError):
                submit(folder, changed, proof, Desk(changed))
        waiting = dict(film, reviews=[])
        with self.assertRaises(ValueError):
            submit(folder, waiting, dict(proof, phase="script"), Desk(waiting))
        desk = Desk(film)
        self.assertEqual(submit(folder, film, proof, desk)["waiting"], "final")
        self.assertEqual(len(desk.reports[0]["storyboard"]["beats"]), len(data["parts"]))

    def test_scheduled_video_stops_at_the_script_then_at_its_private_upload(self):
        link = "https://youtu.be/private1"
        film = dict(self.film, scheduled=True)
        self.desk.film = film.copy()
        with self.assertRaises(ValueError):
            submit(self.folder, film, self.proof, self.desk, link)
        self.assertEqual(submit(self.folder, film, self.proof, self.desk)["waiting"], "script")
        self.assertEqual(self.desk.reports[0]["stage"], "visuals")
        self.assertNotIn("privacy", self.desk.reports[0])

        script = dict(reviewer="user", phase="script", verdict="approved", hash=self.data["hash"])
        ready = dict(self.desk.film, stage="voiced", revision=4, waiting=None, reviews=[script])
        folder = self.root / "final"
        data = self.prepare(ready, folder)
        proof = dict(self.proof, phase="visual", hash=data["hash"])
        desk = Desk(ready)
        for bad in (None, "", "http://youtu.be/private1", "https://me@youtu.be/private1", "https://youtu.be/a b"):
            with self.subTest(link=bad), self.assertRaises(ValueError):
                submit(folder, ready, proof, desk, bad)
        self.assertEqual(desk.files, {})
        desk.stop = "production_report"
        with self.assertRaises(InterruptedError):
            submit(folder, ready, proof, desk, link)
        with self.assertRaises(ValueError):
            submit(folder, ready, proof, desk, "https://youtu.be/another")
        self.assertEqual(submit(folder, ready, proof, desk, link)["waiting"], "final")
        self.assertEqual(len(desk.reports), 1)
        report = desk.reports[0]
        self.assertEqual((report["stage"], report["privacy"]), ("uploaded", "private"))
        self.assertEqual(report["artifacts"][0], dict(kind="youtube", label="private-upload", url=link))

        returned = dict(desk.film, waiting=None, revision=6,
                        reviews=[script, dict(reviewer="user", phase="visual", verdict="needs-work")])
        folder = self.root / "again"
        data = self.prepare(returned, folder)
        desk = Desk(returned)
        submit(folder, returned, dict(proof, hash=data["hash"]), desk, "https://video.example/private2")
        self.assertEqual([(a["kind"], a.get("url")) for a in desk.reports[0]["artifacts"] if a["label"] == "private-upload"],
                         [("preview-url", "https://video.example/private2")])

    def test_only_the_assigned_room_receives_media(self):
        with self.assertRaises(ValueError):
            Room(LINK.replace("https", "http"))
        for bad in ("https://another.invalid", "https://example.invalid/api/houses/other"):
            slot = {"url": bad + "/attachments/" + "f" * 48, "method": "PUT", "maxBytes": 1024}
            with patch.object(Room, "call", return_value={"upload": slot}), patch.object(Room, "request") as put:
                with self.assertRaises(ValueError):
                    Room(LINK).upload({}, "part-001.mp4", b"test")
                put.assert_not_called()
