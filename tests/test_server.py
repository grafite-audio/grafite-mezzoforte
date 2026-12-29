import http.client
import sys
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import run  # noqa: E402


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), run.Handler)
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
        for file in run.WEB.rglob("*"):
            if file.is_file() and not file.name.startswith("."):
                response, body = self.request("/" + file.relative_to(run.WEB).as_posix())
                self.assertEqual(response.status, 200, file)
                self.assertEqual(body, file.read_bytes())
                self.assertEqual(response.headers["Content-Type"], run.MEDIA[file.suffix])

    def test_index_carries_the_security_policy(self):
        response, body = self.request("/")
        self.assertIn(b"Mezzoforte", body)
        self.assertIn("default-src 'none'", response.headers["Content-Security-Policy"])
        self.assertNotIn("unsafe", response.headers["Content-Security-Policy"])

    def test_nothing_outside_web_is_served(self):
        for path in ("/../run.py", "/%2e%2e/run.py", "/..%2frun.py", "//etc/passwd",
                     "/..%5crun.py", "/fonts", "/missing.js", "/%00", "/../package.json"):
            self.assertEqual(self.request(path)[0].status, 404, path)

    def test_other_hosts_and_methods_are_refused(self):
        self.assertEqual(self.request("/", host="example.com")[0].status, 404)
        self.assertEqual(self.request("/", host=f"localhost:{self.port}")[0].status, 404)
        self.assertEqual(self.request("/", method="POST")[0].status, 501)
        response, body = self.request("/", method="HEAD")
        self.assertEqual((response.status, body), (200, b""))


if __name__ == "__main__":
    unittest.main()
