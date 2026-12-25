#!/usr/bin/env python3
"""서버(PHP) 시험 — 진짜 php를 띄우고 HTTP로 두드린다 (M56).

e2e는 `e2e/mock-api.ts`라는 목을 상대로 돈다. 화면은 그걸로 충분하지만 「제주
주소로 오사카가 열리지 않는다」는 약속은 PHP가 하는 것이라 PHP에게 물어야 한다.

    npm run test:server        # php 7.4 이상과 python3만 있으면 된다
"""

import http.client
import json
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

SERVER = Path(__file__).resolve().parent.parent
OSAKA, JEJU = "osaka.test", "jeju.test"
OSAKA_CODE, JEJU_CODE, ADMIN = "osaka-code-123456", "jeju-code-1234567", "admin-code-123456"
JPEG = b"\xff\xd8\xff\xe0" + b"x" * 64

SITES = f"""[
  '{OSAKA}' => ['session' => 'osaka', 'code' => '{OSAKA_CODE}'],
  '{JEJU}'  => ['session' => 'jeju',  'code' => '{JEJU_CODE}'],
]"""


def workspace(title="t"):
    empty = {k: {} for k in ("sheets", "columns", "cards", "days", "entries")}
    return {"schemaVersion": 1, "trips": {"a": {"id": "a", "title": title}}, **empty, "tombstones": []}


class Server(unittest.TestCase):
    sites = SITES
    extra = ""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="tb-server-"))
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        web = self.root / "web"
        web.mkdir()
        for php in SERVER.glob("*.php"):
            if not php.name.startswith("config"):
                shutil.copy(php, web)
        self.data = self.root / "data"
        self.data.mkdir()
        (self.root / "archive").mkdir()
        (web / "config.php").write_text(
            "<?php return ["
            f"'SITES' => {self.sites}, 'ADMIN_TOKEN' => '{ADMIN}', "
            f"'DATA_DIR' => '{self.data}', 'ARCHIVE_DIR' => '{self.root}/archive', {self.extra}];",
            encoding="utf-8",
        )
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        self.log = open(self.root / "php.log", "wb")
        self.addCleanup(self.log.close)
        php = subprocess.Popen(
            ["php", "-d", "display_errors=1", "-d", "error_reporting=-1", "-S", f"127.0.0.1:{self.port}", "-t", str(web)],
            stdout=self.log, stderr=self.log,
        )
        self.addCleanup(php.wait)
        self.addCleanup(php.kill)
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", self.port), 0.1).close()
                return
            except OSError:
                time.sleep(0.02)
        self.fail("php가 뜨지 않았다")

    def call(self, method, path, host=OSAKA, code=None, body=None, admin=None, ip="203.0.113.1", **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        head = {"Host": host, "CF-Connecting-IP": ip, **{k.replace("_", "-"): v for k, v in headers.items()}}
        if code is not None:
            head["X-Sync-Token"] = code
        if admin is not None:
            head["X-Admin-Token"] = admin
        if isinstance(body, dict):
            body = json.dumps(body)
        conn.request(method, path, body, head)
        res = conn.getresponse()
        raw = res.read()
        conn.close()
        try:
            return res.status, json.loads(raw)
        except ValueError:
            return res.status, raw

    def push(self, host, code, title, base=0):
        return self.call("PUT", "/data.php", host, code, {"baseVersion": base, "data": workspace(title)})


class ByDomain(Server):
    def test_each_domain_opens_its_own_trip(self):
        self.assertEqual(self.push(OSAKA, OSAKA_CODE, "오사카")[0], 200)
        self.assertEqual(self.push(JEJU, JEJU_CODE, "제주")[0], 200)
        status, body = self.call("GET", "/data.php", OSAKA, OSAKA_CODE)
        self.assertEqual((status, body["session"], body["data"]["trips"]["a"]["title"]), (200, "osaka", "오사카"))
        status, body = self.call("GET", "/data.php", JEJU, JEJU_CODE)
        self.assertEqual((status, body["session"], body["data"]["trips"]["a"]["title"]), (200, "jeju", "제주"))

    def test_one_trips_code_does_not_open_another(self):
        for path in ("/data.php?meta=1", "/image.php?id=abcdef", "/ai.php?ping=1", "/archive.php?check=1"):
            self.assertEqual(self.call("GET", path, JEJU, OSAKA_CODE)[0], 401, path)
            self.assertEqual(self.call("GET", path, JEJU)[0], 401, path)

    def test_unknown_host_is_refused_everywhere(self):
        for path in ("/data.php?meta=1", "/image.php?id=abcdef", "/ai.php?ping=1", "/archive.php?check=1", "/admin.php"):
            status, body = self.call("GET", path, "evil.test", OSAKA_CODE, admin=ADMIN)
            self.assertEqual((status, body["error"]), (404, "unknown_site"), path)

    def test_host_ignores_case_port_and_trailing_dot(self):
        for host in ("OSAKA.test", "osaka.test:8080", "osaka.test."):
            self.assertEqual(self.call("GET", "/data.php?meta=1", host, OSAKA_CODE)[0], 200, host)

    def test_photos_stay_with_their_trip(self):
        self.assertEqual(self.call("PUT", "/image.php?id=photo1", OSAKA, OSAKA_CODE, JPEG)[0], 200)
        self.assertEqual(self.call("GET", "/image.php?id=photo1", OSAKA, OSAKA_CODE), (200, JPEG))
        self.assertEqual(self.call("GET", "/image.php?id=photo1", JEJU, JEJU_CODE)[0], 404)

    def test_active_pointer_is_ignored(self):
        (self.data / "active.json").write_text('{"active":"jeju"}')
        self.assertEqual(self.call("GET", "/data.php?meta=1", OSAKA, OSAKA_CODE)[1]["session"], "osaka")

    def test_notice_and_archive_folder_belong_to_the_domain(self):
        def admin(host, **body):
            return self.call("POST", "/admin.php", host, admin=ADMIN, body=body)

        self.assertEqual(admin(OSAKA, action="notice", text="오사카 공지")[0], 200)
        self.assertEqual(self.call("GET", "/data.php?meta=1", OSAKA, OSAKA_CODE)[1]["notice"]["text"], "오사카 공지")
        self.assertIsNone(self.call("GET", "/data.php?meta=1", JEJU, JEJU_CODE)[1]["notice"])

        admin(OSAKA, action="archive-settings", folder="osaka-2026")
        self.assertEqual(self.call("POST", "/archive.php?name=a.jpg", OSAKA, OSAKA_CODE, JPEG)[0], 200)
        self.assertTrue((self.root / "archive/osaka-2026/a.jpg").is_file())
        self.assertEqual(self.call("POST", "/archive.php?name=a.jpg", JEJU, JEJU_CODE, JPEG)[1]["error"], "no_folder")

    def test_admin_sees_the_map_but_never_the_codes(self):
        status, body = self.call("GET", "/admin.php", JEJU, admin=ADMIN)
        self.assertEqual((status, body["active"]), (200, "jeju"))
        self.assertEqual(body["sites"], [{"host": OSAKA, "session": "osaka"}, {"host": JEJU, "session": "jeju"}])
        self.assertEqual({s["id"] for s in body["sessions"]}, {"osaka", "jeju"})
        self.assertNotIn(OSAKA_CODE, json.dumps(body))

    def test_admin_cannot_move_everyone(self):
        status, body = self.call("POST", "/admin.php", OSAKA, admin=ADMIN, body={"action": "activate", "id": "jeju"})
        self.assertEqual((status, body["error"]), (409, "fixed_by_domain"))

    def test_trip_code_is_not_the_admin_code(self):
        self.assertEqual(self.call("GET", "/admin.php", OSAKA, admin=OSAKA_CODE)[0], 401)


class Guessing(Server):
    def guess(self, value, **kw):
        return self.call("GET", "/data.php?meta=1", OSAKA, value, **kw)[0]

    def test_ten_different_guesses_close_the_door(self):
        self.assertEqual([self.guess(f"wrong-{i}") for i in range(10)], [401] * 10)
        self.assertEqual(self.guess("wrong-11"), 429)
        self.assertEqual(self.guess(OSAKA_CODE), 429)
        # 다른 사람은 멀쩡하다.
        self.assertEqual(self.guess(OSAKA_CODE, ip="203.0.113.2"), 200)

    def test_guessing_the_admin_code_counts_too(self):
        for i in range(10):
            self.call("GET", "/admin.php", OSAKA, admin=f"wrong-{i}")
        self.assertEqual(self.call("GET", "/admin.php", OSAKA, admin=ADMIN)[0], 429)

    def test_an_old_phone_polling_does_not_lock_itself_out(self):
        self.assertEqual({self.guess("yesterdays-code") for _ in range(30)}, {401})
        self.assertEqual(self.guess(OSAKA_CODE), 200)

    def test_a_missing_code_is_not_a_guess(self):
        self.assertEqual({self.guess(None) for _ in range(15)}, {401})
        self.assertEqual(self.guess(OSAKA_CODE), 200)

    def test_the_window_passes(self):
        for i in range(10):
            self.guess(f"wrong-{i}")
        file = self.data / ".auth-failures.json"
        rows = json.loads(file.read_text())
        for row in rows.values():
            row["at"] -= 901
        file.write_text(json.dumps(rows))
        self.assertEqual(self.guess(OSAKA_CODE), 200)

    def test_codes_are_never_written_to_disk(self):
        self.guess("my-secret-typo")
        self.assertNotIn("my-secret-typo", (self.data / ".auth-failures.json").read_text())

    def test_success_writes_nothing(self):
        self.guess(OSAKA_CODE)
        self.assertFalse((self.data / ".auth-failures.json").exists())


class ShortCode(Server):
    sites = "['osaka.test' => ['session' => 'osaka', 'code' => 'short']]"

    def test_short_code_is_a_configuration_error(self):
        self.assertEqual(self.call("GET", "/data.php?meta=1", OSAKA, "short")[0], 500)


class BadSession(Server):
    sites = "['osaka.test' => ['session' => '../etc', 'code' => 'osaka-code-123456']]"

    def test_session_cannot_be_a_path(self):
        self.assertEqual(self.call("GET", "/data.php?meta=1", OSAKA, OSAKA_CODE)[0], 500)


class WithoutSites(Server):
    """`SITES`가 비면 M46 그대로 — 주소와 무관하게 활성 세션 하나."""

    sites = "[]"
    extra = f"'SYNC_TOKEN' => '{OSAKA_CODE}'"

    def test_any_host_and_the_admin_switch(self):
        self.assertEqual(self.push("anything.test", OSAKA_CODE, "하나")[0], 200)
        self.assertEqual(self.call("GET", "/data.php?meta=1", JEJU, OSAKA_CODE)[1]["session"], "default")
        self.call("POST", "/admin.php", admin=ADMIN, body={"action": "create", "id": "jeju"})
        status, body = self.call("POST", "/admin.php", admin=ADMIN, body={"action": "activate", "id": "jeju"})
        self.assertEqual((status, body["active"], body["sites"]), (200, "jeju", []))
        self.assertEqual(self.call("GET", "/data.php?meta=1", OSAKA, OSAKA_CODE)[1]["session"], "jeju")
        self.call("POST", "/admin.php", admin=ADMIN, body={"action": "notice", "text": "모두에게"})
        self.assertTrue((self.data / "notice.json").is_file())


class NoTokenAtAll(Server):
    sites = "[]"

    def test_missing_token_refuses_everyone(self):
        self.assertEqual(self.call("GET", "/data.php?meta=1", OSAKA, "")[0], 500)


class Import(unittest.TestCase):
    """deploy/pi/import-data.py — 옛 서버에서 아는 것만 옮긴다."""

    script = SERVER.parent / "deploy/pi/import-data.py"

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="tb-import-"))
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        self.old, self.new = self.root / "old", self.root / "new"
        self.new.mkdir()
        self.src = self.old / "sessions/default"
        for folder in ("photos", "daily"):
            (self.src / folder).mkdir(parents=True)
        good = json.dumps({"version": 7, "updatedAt": 1, "evil": "x", "data": workspace("오사카")})
        (self.src / "data.json").write_text(good)
        (self.src / "daily/workspace-20260901.json").write_text(good)
        (self.src / "photos/abcdef.jpg").write_bytes(JPEG)
        (self.src / "photos/nojpeg.jpg").write_bytes(b"<?php system($_GET[0]);")
        (self.src / "photos/shell.php").write_text("<?php")
        (self.src / "photos/linked.jpg").symlink_to("/etc/passwd")

    def run_it(self, *args):
        return subprocess.run(["python3", "-I", str(self.script), *map(str, args)], capture_output=True, text=True)

    def files(self):
        return {str(p.relative_to(self.new)) for p in self.new.rglob("*") if p.is_file()}

    def test_dry_run_writes_nothing(self):
        out = self.run_it(self.old, "--dest", self.new)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("오사카", out.stdout)
        self.assertEqual(self.files(), set())

    def test_only_known_good_files_cross_over(self):
        out = self.run_it(self.old, "--from", "default", "--to", "osaka", "--dest", self.new)
        self.assertEqual(out.returncode, 0, out.stderr)
        base = "sessions/osaka/"
        self.assertEqual(self.files(), {base + "data.json", base + "daily/workspace-20260901.json", base + "photos/abcdef.jpg"})
        moved = json.loads((self.new / base / "data.json").read_text())
        self.assertEqual((moved["version"], moved["data"], "evil" in moved), (7, workspace("오사카"), False))
        for name in ("shell.php", "nojpeg.jpg", "linked.jpg"):
            self.assertIn(name, out.stdout)
        again = self.run_it(self.old, "--from", "default", "--to", "osaka", "--dest", self.new)
        self.assertNotEqual(again.returncode, 0)

    def test_pre_m46_layout(self):
        out = self.run_it(self.src, "--from", "default", "--to", "osaka", "--dest", self.new)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("sessions/osaka/data.json", self.files())

    def test_target_cannot_escape(self):
        out = self.run_it(self.old, "--from", "default", "--to", "../x", "--dest", self.new)
        self.assertNotEqual(out.returncode, 0)
        self.assertEqual(self.files(), set())


if __name__ == "__main__":
    unittest.main()
