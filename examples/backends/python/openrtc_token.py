"""Python 3.7+ — standard library only.  Usage: python3 openrtc_token.py <identity> [name] [room]"""
import base64, hashlib, hmac, json, os, sys, time


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def openrtc_token(api_key, api_secret, identity, name=None, room=None, ttl_seconds=6 * 3600):
    """Signs an access token. Omit `room` for calling (session) tokens."""
    now = int(time.time())
    payload = {"iss": api_key, "sub": str(identity), "iat": now, "exp": now + ttl_seconds,
               "grants": {"publish": True, "subscribe": True}}
    if name:
        payload["name"] = name
    if room:
        payload["room"] = room
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64url(json.dumps(payload, separators=(",", ":")).encode())
    sig = hmac.new(api_secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64url(sig)}"


if __name__ == "__main__":
    args = sys.argv[1:] + [None] * 3
    print(openrtc_token(os.environ["OPENRTC_API_KEY"], os.environ["OPENRTC_API_SECRET"], args[0] or "alice", args[1], args[2]))
