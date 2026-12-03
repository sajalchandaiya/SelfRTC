# Changelog

## 0.1.0 (unreleased)

The first public version.

- **Server:**
  - signaling and a mediasoup SFU, with JWT auth and TURN credentials
  - SQLite storage, a CLI, and the browser SDK served at `/sdk/selfrtc.js`
- **Calling:** 1:1 and group calls (ring several people, add people mid-call), busy, no-answer timeout, several devices per user, call history.
- **Screen sharing:** web, Flutter Android/iOS/desktop.
- **Push ringing:**
  - Web Push (no Firebase needed)
  - Android FCM with a full-screen call UI
  - iOS PushKit with CallKit
- **SDKs:** Web (`@selfrtc/client`) and Flutter (`selfrtc_flutter`), each with a drop-in call UI.
- **Docs:**
  - integration guides for plain HTML/JS, React, Next.js, Vue, Angular and Svelte
  - backend token examples for Python, Ruby, PHP, Go, Java, C# and Node
