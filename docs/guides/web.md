# Web integration guide: plain HTML/JS, React, Next.js, Vue, Angular, Svelte

Add **1:1 calls, group calls and screen sharing** with the drop-in call UI to any web app. The pattern is the same everywhere:

1. **Your backend** has an endpoint that returns a token for the logged-in user. See the [backend guide](backend.md) for Python, Ruby, PHP, Go, Java, .NET and Node.
2. **Your web app** creates **one** `OpenRTC` client after login, calls `mountCallUI()` and `connect()`, and starts calls from your own buttons with `client.calls.invite(...)`.
3. **Optional:** to ring users whose tab is closed, serve the service worker at `/openrtc-sw.js`.

| Stack | Tested by us |
|---|---|
| [Plain HTML / JS (no build step)](#plain-html--javascript-no-npm-no-bundler) | ✅ end-to-end test in CI: browser call with video, against a Python backend |
| [React (Vite, CRA, Remix SPA)](#react) | ✅ React 19 + Vite: built, type-checked, real call with video in Chromium (StrictMode on) |
| [Next.js (App Router)](#nextjs-app-router) | ✅ Next.js 16: built, `next start`, token route + ringing verified in Chromium |
| [Vue 3 / Nuxt](#vue-3) | ✅ Vue 3.5 + Vite: built, `vue-tsc` checked, real call with video in Chromium |
| [Angular](#angular) | ⚠️ same SDK calls; not build-tested yet |
| [Svelte / SvelteKit](#svelte--sveltekit) | ⚠️ same SDK calls; not build-tested yet |

> Throughout this guide, `https://rtc.example.com` is **your** SelfRTC server, and `/api/openrtc-token` is **your** backend endpoint returning `{ "token": "..." }`.

---

## Install

**Plain HTML:** nothing to install. Your SelfRTC server serves the SDK at `https://rtc.example.com/sdk/openrtc.js`.

**npm-based apps** (React, Next, Vue, Angular, Svelte). The packages aren't on npm yet, so build them from the repo once:

```bash
git clone https://github.com/sajalchandaiya/SelfRTC.git && cd SelfRTC
npm ci && npm run build
npm pack -w protocol -w sdks/web       # → openrtc-protocol-0.1.0.tgz + openrtc-client-0.1.0.tgz

# in your app (commit the two .tgz files, e.g. in ./vendor, so CI installs work too)
npm install ./vendor/openrtc-protocol-0.1.0.tgz ./vendor/openrtc-client-0.1.0.tgz
```

**Service worker** (rings when no tab of your site is open). Put it at your site root, so that it is served at `/openrtc-sw.js`:

```bash
cp node_modules/@openrtc/client/sw/openrtc-sw.js public/        # Vite, Next.js, CRA, Nuxt, SvelteKit (static/)
# or download it: curl -o public/openrtc-sw.js https://rtc.example.com/sdk/openrtc-sw.js
```

Without the service worker, calls still ring while a tab is open, through the open connection and a system notification.

---

## Plain HTML / JavaScript (no npm, no bundler)

This is a complete page: it signs in, connects, and places calls from your own form. The full file is in [`examples/plain-html/index.html`](../../examples/plain-html/index.html). It runs with the Python backend in [`examples/backends/python/app.py`](../../examples/backends/python/app.py), which uses only the standard library:

```bash
OPENRTC_URL=https://rtc.example.com OPENRTC_API_KEY=... OPENRTC_API_SECRET=... python3 examples/backends/python/app.py
# open http://localhost:8000/?me=alice and http://localhost:8000/?me=bob, then call one from the other
```

The important part:

```html
<script type="module">
  import { OpenRTC } from 'https://rtc.example.com/sdk/openrtc.js'; // served by your SelfRTC server

  const client = new OpenRTC({
    serverUrl: 'https://rtc.example.com',
    displayName: 'Alice',
    tokenProvider: async () => (await (await fetch('/api/openrtc-token')).json()).token,
  });
  client.mountCallUI();      // incoming / outgoing / in-call / group / screen-share screens
  await client.connect();    // online: can receive and place calls

  document.querySelector('#call-bob').onclick = () => client.calls.invite({ to: 'bob', video: true });
</script>
<button id="call-bob">📹 Call Bob</button>
```

This also works in server-rendered apps (Django templates, Rails views, Laravel Blade, PHP, ASP.NET Razor, JSP): add the `<script type="module">` to your layout.

---

## React

Create one client for the logged-in user, share it through context, and use a `CallButton` anywhere.

```tsx
// src/useSelfRTC.tsx: one call client for the logged-in user, shared through React context.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { OpenRTC } from '@openrtc/client';

const CallContext = createContext<OpenRTC | null>(null);

export function CallProvider({ user, children }: { user: { id: string; name: string } | null; children: ReactNode }) {
  const [client, setClient] = useState<OpenRTC | null>(null);

  useEffect(() => {
    if (!user) return; // logged out: no calls
    const c = new OpenRTC({
      serverUrl: import.meta.env.VITE_SELFRTC_URL, // e.g. https://rtc.example.com
      displayName: user.name,
      // Your backend endpoint (see docs/guides/backend.md). Cookies/session identify the user.
      tokenProvider: async () => (await (await fetch('/api/openrtc-token', { credentials: 'include' })).json()).token,
    });
    const unmountUI = c.mountCallUI(); // incoming / outgoing / in-call / group / screen-share screens
    c.connect().catch((e) => console.error('SelfRTC connect failed', e));
    setClient(c);
    return () => { unmountUI(); c.disconnect(); setClient(null); };
  }, [user?.id]);

  return <CallContext.Provider value={client}>{children}</CallContext.Provider>;
}

export const useCalls = () => useContext(CallContext);
```

```tsx
// src/CallButton.tsx: put it anywhere (profile page, chat header, contact list…).
import { useCalls } from './useSelfRTC';

export function CallButton({ userId, video = true }: { userId: string | string[]; video?: boolean }) {
  const client = useCalls();
  return (
    <button disabled={!client} onClick={() => client?.calls.invite({ to: userId, video })}>
      {video ? '📹 Video call' : '📞 Voice call'}
    </button>
  );
}
```

```tsx
// src/main.tsx
import { createRoot } from 'react-dom/client';
import { CallProvider } from './useSelfRTC';
import { CallButton } from './CallButton';

const currentUser = { id: 'alice', name: 'Alice' }; // from your auth

createRoot(document.getElementById('root')!).render(
  <CallProvider user={currentUser}>
    <CallButton userId="bob" />
    <CallButton userId="bob" video={false} />
    <CallButton userId={['bob', 'carol']} />
  </CallProvider>,
);
```

Set `VITE_SELFRTC_URL=https://rtc.example.com` in `.env`. With Create React App, use `process.env.REACT_APP_SELFRTC_URL` instead.

---

## Next.js (App Router)

Three files are needed:
- a server-only token helper;
- a route handler;
- a client provider that loads the SDK in the browser only.

```ts
// lib/openrtc-token.ts: server-only. Signs SelfRTC access tokens (HS256 JWT), no dependencies.
import 'server-only';
import { createHmac } from 'node:crypto';

const b64url = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

export function openrtcToken(identity: string, name?: string, room?: string, ttlSeconds = 6 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    iss: process.env.OPENRTC_API_KEY, sub: identity, iat: now, exp: now + ttlSeconds,
    grants: { publish: true, subscribe: true },
  };
  if (name) payload.name = name;
  if (room) payload.room = room; // omit for calling (session) tokens
  const unsigned = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}`;
  return `${unsigned}.${createHmac('sha256', process.env.OPENRTC_API_SECRET!).update(unsigned).digest('base64url')}`;
}
```

```ts
// app/api/openrtc-token/route.ts: GET /api/openrtc-token → { token }
import { NextResponse } from 'next/server';
import { openrtcToken } from '@/lib/openrtc-token';

async function getCurrentUser(): Promise<{ id: string; name: string } | null> {
  // Replace with your auth: NextAuth `auth()`, Clerk `currentUser()`, Supabase, your session cookie…
  return { id: 'alice', name: 'Alice' };
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return NextResponse.json({ token: openrtcToken(user.id, user.name) });
}
```

```tsx
// components/CallProvider.tsx
'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { OpenRTC } from '@openrtc/client';

const CallContext = createContext<OpenRTC | null>(null);
export const useCalls = () => useContext(CallContext);

export function CallProvider({ user, children }: { user: { id: string; name: string } | null; children: ReactNode }) {
  const [client, setClient] = useState<OpenRTC | null>(null);

  useEffect(() => {
    if (!user) return;
    let c: OpenRTC | undefined;
    let unmountUI = () => {};
    let cancelled = false;
    // Load the SDK in the browser only (it uses WebRTC / DOM APIs).
    import('@openrtc/client').then(({ OpenRTC }) => {
      if (cancelled) return;
      c = new OpenRTC({
        serverUrl: process.env.NEXT_PUBLIC_SELFRTC_URL!, // e.g. https://rtc.example.com
        displayName: user.name,
        tokenProvider: async () => (await (await fetch('/api/openrtc-token')).json()).token,
      });
      unmountUI = c.mountCallUI();
      c.connect().catch((e) => console.error('SelfRTC connect failed', e));
      setClient(c);
    });
    return () => { cancelled = true; unmountUI(); c?.disconnect(); setClient(null); };
  }, [user?.id]);

  return <CallContext.Provider value={client}>{children}</CallContext.Provider>;
}

export function CallButton({ userId, video = true }: { userId: string | string[]; video?: boolean }) {
  const client = useCalls();
  return (
    <button disabled={!client} onClick={() => client?.calls.invite({ to: userId, video })}>
      {video ? '📹 Video call' : '📞 Voice call'}
    </button>
  );
}
```

```tsx
// app/layout.tsx
import { CallProvider } from '@/components/CallProvider';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = { id: 'alice', name: 'Alice' }; // from your auth (server side)
  return (
    <html lang="en">
      <body>
        <CallProvider user={user}>{children}</CallProvider>
      </body>
    </html>
  );
}
```

```tsx
// app/page.tsx
import { CallButton } from '@/components/CallProvider';

export default function Page() {
  return <main><h1>Contacts</h1><p>Bob <CallButton userId="bob" /></p></main>;
}
```

`.env.local`:

```ini
NEXT_PUBLIC_SELFRTC_URL=https://rtc.example.com
OPENRTC_API_KEY=APIxxxxxxxx              # server-only (no NEXT_PUBLIC_ prefix!)
OPENRTC_API_SECRET=your-32+-char-secret  # server-only
```

Copy `openrtc-sw.js` into `public/`. On the **Pages Router**, use the same `CallProvider` in `_app.tsx` and put the token endpoint in `pages/api/openrtc-token.ts`.

---

## Vue 3

```ts
// src/useSelfRTC.ts: one call client for the logged-in user (call once, in App.vue).
import { onBeforeUnmount, provide, inject, shallowRef, watch, type Ref, type ShallowRef } from 'vue';
import { OpenRTC } from '@openrtc/client';

const KEY = Symbol('selfrtc');

export function provideCalls(user: Ref<{ id: string; name: string } | null>) {
  const client = shallowRef<OpenRTC | null>(null);
  let unmountUI = () => {};
  const stop = () => { unmountUI(); client.value?.disconnect(); client.value = null; };

  watch(() => user.value?.id, () => {
    stop();
    if (!user.value) return;
    const c = new OpenRTC({
      serverUrl: import.meta.env.VITE_SELFRTC_URL, // e.g. https://rtc.example.com
      displayName: user.value.name,
      tokenProvider: async () => (await (await fetch('/api/openrtc-token', { credentials: 'include' })).json()).token,
    });
    unmountUI = c.mountCallUI();
    c.connect().catch((e) => console.error('SelfRTC connect failed', e));
    client.value = c;
  }, { immediate: true });

  onBeforeUnmount(stop);
  provide(KEY, client);
  return client;
}

export const useCalls = () => inject<ShallowRef<OpenRTC | null>>(KEY)!;
```

```vue
<!-- src/CallButton.vue -->
<script setup lang="ts">
import { useCalls } from './useSelfRTC';
const props = withDefaults(defineProps<{ userId: string | string[]; video?: boolean }>(), { video: true });
const client = useCalls();
const call = () => client.value?.calls.invite({ to: props.userId, video: props.video });
</script>

<template>
  <button :disabled="!client" @click="call">{{ video ? '📹 Video call' : '📞 Voice call' }}</button>
</template>
```

```vue
<!-- src/App.vue -->
<script setup lang="ts">
import { ref } from 'vue';
import { provideCalls } from './useSelfRTC';
import CallButton from './CallButton.vue';

const me = new URLSearchParams(location.search).get('me') ?? 'alice'; // from your auth
const user = ref({ id: me, name: me });
provideCalls(user);
</script>

<template>
  <CallButton user-id="bob" />
</template>
```

**Nuxt:** do the same in a client-only plugin (`plugins/selfrtc.client.ts`) or a `<ClientOnly>` component, and copy the service worker into `public/`.

---

## Angular

⚠️ Not build-tested yet. It uses the same SDK calls as the tested examples.

```ts
// call.service.ts
import { Injectable, OnDestroy, signal } from '@angular/core';
import { OpenRTC } from '@openrtc/client';
import { environment } from '../environments/environment';

@Injectable({ providedIn: 'root' })
export class CallService implements OnDestroy {
  readonly client = signal<OpenRTC | null>(null);
  private unmountUI = () => {};

  /** Call after login. */
  start(user: { id: string; name: string }) {
    this.stop();
    const c = new OpenRTC({
      serverUrl: environment.selfrtcUrl, // https://rtc.example.com
      displayName: user.name,
      tokenProvider: async () => (await (await fetch('/api/openrtc-token', { credentials: 'include' })).json()).token,
    });
    this.unmountUI = c.mountCallUI();
    c.connect().catch((e) => console.error('SelfRTC connect failed', e));
    this.client.set(c);
  }

  /** Call on logout. */
  stop() {
    this.unmountUI();
    this.client()?.disconnect();
    this.client.set(null);
  }

  call(to: string | string[], video = true) {
    return this.client()?.calls.invite({ to, video });
  }

  ngOnDestroy() { this.stop(); }
}

// in a component template:  <button (click)="calls.call('bob')">📹 Video call</button>
```

To serve the service worker at the root, add `{ "glob": "openrtc-sw.js", "input": "node_modules/@openrtc/client/sw", "output": "/" }` to `assets` in `angular.json`.

---

## Svelte / SvelteKit

⚠️ Not build-tested yet. It uses the same SDK calls as the tested examples.

```svelte
<!-- CallProvider.svelte (SvelteKit: render it in +layout.svelte) -->
<script lang="ts">
  import { onMount, setContext } from 'svelte';
  import { writable } from 'svelte/store';
  import type { OpenRTC } from '@openrtc/client';

  export let user: { id: string; name: string };
  const client = writable<OpenRTC | null>(null);
  setContext('selfrtc', client);

  onMount(() => {
    let c: OpenRTC | undefined;
    let unmountUI = () => {};
    // Browser only (SvelteKit renders on the server first).
    import('@openrtc/client').then(({ OpenRTC }) => {
      c = new OpenRTC({
        serverUrl: import.meta.env.VITE_SELFRTC_URL,
        displayName: user.name,
        tokenProvider: async () => (await (await fetch('/api/openrtc-token')).json()).token,
      });
      unmountUI = c.mountCallUI();
      c.connect();
      client.set(c);
    });
    return () => { unmountUI(); c?.disconnect(); };
  });
</script>
<slot />

<!-- anywhere:  const client = getContext('selfrtc');  <button on:click={() => $client?.calls.invite({ to: 'bob', video: true })}>Call</button> -->
```

Put the service worker in `static/openrtc-sw.js`.

---

## Your own UI instead of the drop-in screens

Skip `mountCallUI()` and use the events:

```ts
client.calls.on('incoming', (call) => {
  showIncomingDialog(call.info.caller.displayName, {
    onAccept: async () => {
      const room = await call.accept();            // joins media
      room.on('trackSubscribed', (track) => videoGrid.append(track.attach()));
    },
    onDecline: () => call.reject(),
  });
});

const call = await client.calls.invite({ to: 'bob', video: true });
call.on('accepted', () => {});                      // bob answered
call.on('ended', (reason) => {});                   // cancelled | rejected | busy | no_answer | hangup | …
call.on('updated', (info) => {});                   // group: who is ringing / joined / left
await call.addParticipants(['carol']);              // group call
await call.room?.localParticipant.setMicrophoneEnabled(false);
await call.room?.localParticipant.setScreenShareEnabled(true);
await call.hangup();
```

---

## Common pitfalls

| Symptom | Fix |
|---|---|
| `getUserMedia` fails / no camera prompt | Pages must be served over **HTTPS** (or `localhost`). |
| Connects locally but calls have no video in production | Set `OPENRTC_ANNOUNCED_ADDRESS` to the server's public IP, open UDP 40000–49999, and add TURN. See the [deploy guide](../../README.md#-deploy-on-your-own-server). |
| `401` from the server | The token was signed with a different secret than `OPENRTC_API_KEYS`, or it expired. Make sure `tokenProvider` fetches a **fresh** token each time. |
| Two call screens appear / double ringing | You created two clients. Create exactly **one** per logged-in user, and `disconnect()` it on logout or unmount. |
| `window is not defined` (SSR) | Import the SDK in the browser only: `useEffect`, `onMount`, or `import()` in a client component. |
| No ringing with the tab closed | Serve `/openrtc-sw.js` from your site's origin over HTTPS with a trusted certificate. |
