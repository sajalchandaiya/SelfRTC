# Security policy

## Reporting a vulnerability

Please report security issues **privately** with [GitHub's private vulnerability reporting](https://github.com/sajalchandaiya/SelfRTC/security/advisories/new). Don't use a public issue.

Include what you found, how to reproduce it, and the impact. You'll get a reply within a few days. Once a fix is released, we'll credit you unless you'd rather stay anonymous.

## Deployment checklist

- `SELFRTC_DEV_MODE` must be **off** in production. It exposes `/dev/token`, which lets anyone get a token.
- API secrets must be at least 32 random characters. Keep them in your backend's environment only, never in a frontend bundle or a mobile app.
- Serve SelfRTC over HTTPS (for example Caddy or nginx with Let's Encrypt).
- Keep access tokens short-lived (a few hours). The SDKs fetch new ones through `tokenProvider`.
- Use a long random `SELFRTC_TURN_SECRET`. The bundled coturn config blocks relaying to private networks.
