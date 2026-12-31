"""Serve Mezzoforte on this computer and open it in the browser.

Standard library only. The server is read-only, listens on 127.0.0.1 and
answers only requests addressed to it, so other web sites cannot use it.
"""
import argparse
import http.client
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from . import __version__

# Installed, the pages are in the package; in the repository, beside python/.
HERE = Path(__file__).resolve().parent
WEB = next(path for path in (HERE / "web", HERE.parent.parent / "web")
           if (path / "index.html").is_file())
# A fixed port keeps the same origin, and so the same browser storage.
DEFAULT_PORT = 8770
MEDIA = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".txt": "text/plain; charset=utf-8",
    ".mezzo": "application/json; charset=utf-8",
}
POLICY = ("default-src 'none'; script-src 'self'; style-src 'self'; "
          "font-src 'self'; img-src 'self' blob:; connect-src 'self'; "
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
# The web version sends them too: see tools/build_site.py.
PROTECTIONS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": POLICY,
}


def find_asset(target):
    """The file for a request target, or None when it must not be served."""
    path = unquote(urlsplit(target).path)
    if "\0" in path or "\\" in path:
        return None
    asset = (WEB / (path.lstrip("/") or "index.html")).resolve()
    if (not asset.is_relative_to(WEB) or asset.suffix not in MEDIA
            or not asset.is_file()):
        return None
    return asset


class Handler(BaseHTTPRequestHandler):
    server_version = "Mezzoforte"
    sys_version = ""

    def log_message(self, _format, *_args):
        pass

    def reply(self, status, content, media):
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        for name, value in PROTECTIONS.items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def do_GET(self):
        host = self.headers.get_all("Host")
        asset = (find_asset(self.path)
                 if host == [f"127.0.0.1:{self.server.server_port}"] else None)
        if asset is None:
            self.reply(404, b"Not found", "text/plain")
        else:
            self.reply(200, asset.read_bytes(), MEDIA[asset.suffix])

    do_HEAD = do_GET


def is_running(port):
    """Whether the program that holds the port is Mezzoforte."""
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        connection.request("HEAD", "/")
        return (connection.getresponse().headers.get("Server") or "").startswith(Handler.server_version)
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(prog="grafite-mezzoforte", description="Run the Mezzoforte editor.")
    parser.add_argument("--version", action="version", version=f"Mezzoforte {__version__}")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--no-open", action="store_true",
                        help="do not open the browser")
    options = parser.parse_args()
    try:
        server = ThreadingHTTPServer(("127.0.0.1", options.port), Handler)
    except OSError as error:
        if not is_running(options.port):
            sys.exit(f"Cannot listen on port {options.port}: {error.strerror}. Use --port to choose another.")
        url = f"http://127.0.0.1:{options.port}/"
        print(f"Mezzoforte is already running: {url}")
        if not options.no_open:
            webbrowser.open(url)
        return
    url = f"http://127.0.0.1:{server.server_port}/"
    print(f"Mezzoforte: {url}  (Ctrl-C stops it)", flush=True)
    if not options.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
