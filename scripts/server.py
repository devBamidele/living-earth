"""Tiny localhost-only static server for Living Earth.

Why a server at all: WebKit refuses to upload file:// images into WebGL
(SecurityError) and won't import ES module files from file://, both verified
in WKWebView on macOS 26.6. Serving from 127.0.0.1 fixes both.

- Binds to 127.0.0.1 only (never reachable from the network).
- Serves an allowlist of paths only (no .git, .venv, assets/source, scripts).
- HTML/JS/config: no-cache, so edits show up on reload.
  Textures: cached for a day.
Python 3.9 compatible (uses /usr/bin/python3 so launchd has a stable path).
"""
import http.server
import os
import re
import sys

PORT = int(os.environ.get("LIVING_EARTH_PORT", "8763"))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

ALLOWED = re.compile(
    r"^/(index\.html|config(\.example)?\.js|favicon\.ico"
    r"|src/[\w\-/]+\.js|vendor/[\w\-.]+\.js"
    r"|assets/[\w\-]+\.(jpg|png))$"
)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".html": "text/html; charset=utf-8",
    }

    def do_GET(self):
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path == "/":
            self.path = "/index.html"
            path = "/index.html"
        if not ALLOWED.match(path):
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        self.do_GET()

    def end_headers(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/assets/"):
            self.send_header("Cache-Control", "public, max-age=86400")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep launchd logs quiet: errors only
        if args and str(args[1]).startswith(("4", "5")) and args[1] != "404":
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print("Living Earth: http://localhost:%d" % PORT, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
