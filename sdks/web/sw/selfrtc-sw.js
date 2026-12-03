/*
 * SelfRTC service worker — rings for incoming calls while no tab of your app is open.
 * Serve this file from your site (e.g. copy to /public/selfrtc-sw.js). The SDK registers it.
 *
 * Push payload: CallPushPayload (see @selfrtc/protocol).
 *   call.incoming          → notification with Accept / Decline
 *   call.cancelled|missed  → replace (same tag) with "Missed call"
 *   call.handledElsewhere  → close the ringing notification
 * Accept / click opens the app at the page that registered this worker with
 * ?selfrtcCall=<id>&selfrtcAction=accept; the SDK then answers automatically.
 * Decline calls POST {serverUrl}/v1/calls/{id}/reject with the payload's ticket (no page needed).
 */
/* eslint-env serviceworker */

const OPEN_PATH = new URL(self.location.href).searchParams.get('open') || '/';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data && event.data.json();
  } catch {
    return;
  }
  if (!data || !data.type || !data.callId) return;
  event.waitUntil(handlePush(data));
});

async function handlePush(d) {
  const tag = `selfrtc-call-${d.callId}`;
  if (d.type === 'call.incoming') {
    if (Number(d.ringUntil) < Date.now()) return;
    await self.registration.showNotification(`Incoming ${d.video === 'true' ? 'video' : 'voice'} call`, {
      body: `${d.callerName} is calling`,
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: [400, 200, 400, 200, 400],
      data: d,
      actions: [
        { action: 'accept', title: 'Accept' },
        { action: 'decline', title: 'Decline' },
      ],
    });
    // No timer here: keeping the push event alive would delay the next push (e.g. the cancel).
    // The server sends call.missed / call.cancelled when ringing stops.
    return;
  }
  if (d.type === 'call.missed' || d.type === 'call.cancelled') {
    // Same tag: replaces the ringing notification in place (no close-then-show race).
    await self.registration.showNotification('Missed call', {
      body: `${d.callerName} called you`,
      tag,
      renotify: false,
      // Stay until dismissed so a missed call is still there when the user unlocks the device.
      requireInteraction: true,
      data: { ...d, type: 'call.missed' },
    });
    return;
  }
  await closeTag(tag); // call.handledElsewhere
}

async function closeTag(tag) {
  for (const n of await self.registration.getNotifications({ tag })) n.close();
}

self.addEventListener('notificationclick', (event) => {
  const d = event.notification.data || {};
  event.notification.close();
  if (event.action === 'decline' && !d.ticket) {
    // Shown by an open page (no push ticket): let the page decline.
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
        for (const c of all) c.postMessage({ selfrtc: 'decline', callId: d.callId });
      }),
    );
    return;
  }
  if (event.action === 'decline') {
    event.waitUntil(
      fetch(`${d.serverUrl}/v1/calls/${encodeURIComponent(d.callId)}/reject`, {
        method: 'POST',
        headers: { authorization: `Bearer ${d.ticket}`, 'content-type': 'application/json' },
        body: '{"reason":"declined"}',
      }).catch(() => {}),
    );
    return;
  }
  const url = new URL(OPEN_PATH, self.location.origin);
  if (d.type === 'call.incoming') {
    url.searchParams.set('selfrtcCall', d.callId);
    url.searchParams.set('selfrtcAction', event.action === 'accept' ? 'accept' : 'show');
  }
  event.waitUntil(openOrFocus(url.href));
});

async function openOrFocus(href) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of all) {
    if (new URL(c.url).pathname === new URL(href).pathname && 'focus' in c) {
      await c.navigate(href).catch(() => {});
      return c.focus();
    }
  }
  return self.clients.openWindow(href);
}
