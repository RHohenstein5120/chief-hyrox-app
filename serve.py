#!/usr/bin/env python3
"""Serve the production dist/ folder under the GitHub Pages subpath."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from urllib.parse import unquote, urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "dist")
BASE = "/chief-hyrox-app"
PORT = int(os.environ.get("PORT", "4173"))


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "text/javascript",
        ".json": "application/json",
        ".css": "text/css",
        ".png": "image/png",
        ".svg": "image/svg+xml",
        ".html": "text/html",
    }

    def translate_path(self, path):
        parsed = urlparse(path)
        rel = unquote(parsed.path)
        if rel == BASE or rel == BASE + "/":
            rel = "/index.html"
        elif rel.startswith(BASE + "/"):
            rel = rel[len(BASE):]
        else:
            return os.path.join(DIST, "__missing__")
        rel = rel.lstrip("/")
        full = os.path.normpath(os.path.join(DIST, rel))
        if not full.startswith(DIST):
            return os.path.join(DIST, "__missing__")
        return full

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    if not os.path.isdir(DIST):
        raise SystemExit("dist/ is missing. Run npm run build first.")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Chief's HYROX running at http://127.0.0.1:{PORT}{BASE}/", flush=True)
    server.serve_forever()
