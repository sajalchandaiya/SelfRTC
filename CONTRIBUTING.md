# Contributing to SelfRTC

Thanks for helping make free, self-hosted calling better! Issues, docs fixes and pull requests are all welcome.

## Set up

```bash
git clone https://github.com/sajalchandaiya/SelfRTC.git && cd SelfRTC
npm install
npm run dev                 # server + demos on http://localhost:7880 (call.html, index.html)
```

Requirements: **Node.js 22+**. For the Flutter SDK you also need Flutter 3.27+.

## Before you open a pull request

```bash
npm run test:all                     # server, calling, backend token examples, real-browser e2e
cd sdks/flutter && flutter analyze --no-fatal-infos && flutter test     # if you touched the Flutter SDK
```

The browser tests need Chromium: `npx playwright-core install chromium`.

## Ground rules

- **The protocol is the source of truth.** If you change a message, update `protocol/src/index.ts` **and** `protocol/README.md`, then both SDKs.
- **Keep both SDKs in sync.** A feature in the Web SDK should land in the Flutter SDK too, or come with an issue that tracks it.
- **Test what you change.** Calling and signaling logic go in `tests/*.test.mjs`; UI and browser behaviour go in `tests/e2e/`.
- **Docs:** if users will notice the change, update the README or the guide in `docs/guides/`.
- **No secrets** in code, tests or examples.

## Good first contributions

- Integration guides for more stacks (Remix, Astro, SolidJS, Laravel Livewire, …)
- Token examples for more languages in `examples/backends/` (add them to `tests/backend-tokens.test.mjs`)
- Translations of the call UI strings
- Trying the Docker deployment and reporting what breaks

## Reporting security issues

Please **don't** open a public issue. See [SECURITY.md](SECURITY.md).

## Other ways to help

⭐ Star the repo, share it, or [buy me a coffee ☕](https://buymeacoffee.com/sajal0206). Thank you!
