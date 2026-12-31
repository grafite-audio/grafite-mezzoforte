import contextlib
import http.client
import io
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from grafite_mezzoforte import server as mezzoforte  # noqa: E402


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), mezzoforte.Handler)
        cls.port = cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def request(self, path, method="GET", host=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.putrequest(method, path, skip_host=True)
        connection.putheader("Host", host or f"127.0.0.1:{self.port}")
        connection.endheaders()
        response = connection.getresponse()
        body = response.read()
        connection.close()
        return response, body

    def test_every_web_file_is_served_with_its_type(self):
        for file in mezzoforte.WEB.rglob("*"):
            if file.is_file() and not file.name.startswith("."):
                response, body = self.request("/" + file.relative_to(mezzoforte.WEB).as_posix())
                self.assertEqual(response.status, 200, file)
                self.assertEqual(body, file.read_bytes())
                self.assertEqual(response.headers["Content-Type"], mezzoforte.MEDIA[file.suffix])

    def test_index_carries_the_security_policy(self):
        response, body = self.request("/")
        self.assertIn(b"Mezzoforte", body)
        self.assertIn("default-src 'none'", response.headers["Content-Security-Policy"])
        self.assertNotIn("unsafe", response.headers["Content-Security-Policy"])

    def test_nothing_outside_web_is_served(self):
        for path in ("/../run.py", "/%2e%2e/run.py", "/..%2frun.py", "//etc/passwd",
                     "/..%5crun.py", "/fonts", "/missing.js", "/%00", "/../package.json",
                     "/../python/grafite_mezzoforte/server.py"):
            self.assertEqual(self.request(path)[0].status, 404, path)

    def test_other_hosts_and_methods_are_refused(self):
        self.assertEqual(self.request("/", host="example.com")[0].status, 404)
        self.assertEqual(self.request("/", host=f"localhost:{self.port}")[0].status, 404)
        self.assertEqual(self.request("/", method="POST")[0].status, 501)
        response, body = self.request("/", method="HEAD")
        self.assertEqual((response.status, body), (200, b""))

    def start(self, *arguments):
        output = io.StringIO()
        with mock.patch("sys.argv", ["grafite-mezzoforte", *arguments]), mock.patch("webbrowser.open") as opened, contextlib.redirect_stdout(output):
            mezzoforte.main()
        return output.getvalue(), opened

    def test_a_second_start_opens_the_one_that_runs(self):
        output, opened = self.start("--port", str(self.port))
        self.assertIn("already running", output)
        opened.assert_called_once_with(f"http://127.0.0.1:{self.port}/")

    def test_a_port_of_another_program_is_left_alone(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler) as other:
            threading.Thread(target=other.serve_forever, daemon=True).start()
            with mock.patch("sys.stderr", io.StringIO()), self.assertRaises(SystemExit) as stopped:
                self.start("--port", str(other.server_port))
            other.shutdown()
        self.assertIn("Use --port", str(stopped.exception))

    def test_the_folder_for_a_web_server_has_the_same_protections(self):
        build = [sys.executable, str(ROOT / "tools/build_site.py")]
        with tempfile.TemporaryDirectory() as folder:
            site = Path(folder) / "site"
            for _ in range(2):      # a second time it replaces its own work
                subprocess.run([*build, str(site)], check=True, capture_output=True)
            if sys.platform != "win32":
                self.assertTrue(all(path.stat().st_mode & 0o004 for path in (site, *site.rglob("*"))))
            settings = (site / ".htaccess").read_text("utf-8")
            for name, value in mezzoforte.PROTECTIONS.items():
                self.assertIn(f'{name} "{value}"', settings)
            # It must also work in a folder of another site.
            self.assertNotRegex((site / "index.html").read_text("utf-8"), r'(src|href)="/')
            (Path(folder) / "mine.txt").write_text("keep")
            self.assertNotEqual(subprocess.run([*build, folder], capture_output=True).returncode, 0)
            self.assertTrue((Path(folder) / "mine.txt").exists())

    def test_the_two_packages_agree_on_the_version(self):
        self.assertEqual(json.loads((ROOT / "package.json").read_text("utf-8"))["version"], mezzoforte.__version__)


if __name__ == "__main__":
    unittest.main()
