"""
SelfRTC + a Python backend, standard library only (no Flask/Django needed to try it).

  SELFRTC_URL=http://localhost:7880 SELFRTC_API_KEY=... SELFRTC_API_SECRET=... python3 app.py
  → open http://localhost:8000/?me=alice and http://localhost:8000/?me=bob, call one from the other.

Serves examples/plain-html/index.html and GET /api/selfrtc-token → {"token", "serverUrl"}.
For Flask / FastAPI / Django versions of the endpoint, see docs/guides/backend.md.
"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from selfrtc_token import selfrtc_token

SERVER_URL = os.environ.get("SELFRTC_URL", "http://localhost:7880").rstrip("/")
API_KEY = os.environ["SELFRTC_API_KEY"]
API_SECRET = os.environ["SELFRTC_API_SECRET"]
PORT = int(os.environ.get("PORT", "8000"))
PAGE = Path(__file__).resolve().parents[2] / "plain-html" / "index.html"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/api/selfrtc-token":
            # DEMO ONLY: the user comes from the query string. In a real app, take it from your
            # login session (e.g. request.user.id) and never let the client choose who it is.
            user = (parse_qs(url.query).get("user") or [""])[0].strip()
            if not user:
                return self._send(400, "application/json", b'{"error":"user is required"}')
            body = {"token": selfrtc_token(API_KEY, API_SECRET, user, name=user), "serverUrl": SERVER_URL}
            return self._send(200, "application/json", json.dumps(body).encode())
        if url.path in ("/", "/index.html"):
            return self._send(200, "text/html; charset=utf-8", PAGE.read_bytes())
        self._send(404, "text/plain", b"not found")

    def _send(self, status, ctype, body):
        self.send_response(status)
        self.send_header("content-type", ctype)
        self.send_header("content-length", str(len(body)))
        self.send_header("cache-control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"Open http://localhost:{PORT}/?me=alice and http://localhost:{PORT}/?me=bob  (SelfRTC: {SERVER_URL})")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
