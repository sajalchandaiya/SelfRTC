import { OpenRTC, icon, type Call, type CallEndedReason } from '@openrtc/client';
import type { CallInfo } from '@openrtc/protocol';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
let client: OpenRTC | undefined;
let me = '';

// Static icons
$('logo').innerHTML = icon('phone');
$('copy').innerHTML = icon('copy');
$('signout').innerHTML = icon('logOut');
document.querySelector('[data-kind="video"]')!.innerHTML = `${icon('video')}<span>Video call</span>`;
document.querySelector('[data-kind="voice"]')!.innerHTML = `${icon('phone')}<span>Voice call</span>`;

// ───────────────────────── helpers

function toast(text: string) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout((t as unknown as { _h?: number })._h);
  (t as unknown as { _h?: number })._h = window.setTimeout(() => t.classList.remove('show'), 2800);
}

function color(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `linear-gradient(135deg,hsl(${hue} 70% 55%),hsl(${(hue + 40) % 360} 70% 42%))`;
}

function avatarEl(name: string) {
  const a = document.createElement('div');
  a.className = 'avatar';
  a.style.background = color(name);
  a.textContent = name.split(/[\s._-]+/).filter(Boolean).map((p) => p[0]).join('').slice(0, 2).toUpperCase() || '?';
  return a;
}

function timeAgo(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

async function sessionToken(user: string): Promise<string> {
  // DEV ONLY: in a real app your backend mints the session token (a token without a room).
  const res = await fetch(`/dev/token?identity=${encodeURIComponent(user)}&name=${encodeURIComponent(user)}`);
  return (await res.json()).token;
}

const ENDED: Partial<Record<CallEndedReason, string>> = {
  rejected: 'Call declined',
  busy: 'User is busy',
  no_answer: 'No answer',
  failed: 'Call failed',
};

// ───────────────────────── sign in / out

async function signIn(user: string) {
  me = user;
  localStorage.setItem('demo.me', user);
  client = new OpenRTC({ serverUrl: location.origin, displayName: user, tokenProvider: () => sessionToken(user) });
  (window as unknown as { openrtcClient: OpenRTC }).openrtcClient = client;
  client.mountCallUI();

  const pill = $('status');
  const labels = { connected: 'Online', connecting: 'Connecting…', reconnecting: 'Reconnecting…', disconnected: 'Offline' } as const;
  client.calls.on('connectionStateChanged', (s) => {
    pill.textContent = labels[s];
    pill.className = `pill ${s}`;
  });
  client.calls.on('callStarted', (call: Call) => {
    call.on('ended', (reason) => {
      if (call.direction === 'outgoing' && ENDED[reason]) toast(`${call.remoteUser.displayName}: ${ENDED[reason]}`);
      setTimeout(loadRecents, 500);
    });
  });

  await client.connect();
  $('who').textContent = user;
  $('my-avatar').replaceWith(Object.assign(avatarEl(user), { id: 'my-avatar' }));
  $('signin').hidden = true;
  $('app').hidden = false;
  updateNotifyBox();
  void loadRecents();
}

$('login').addEventListener('submit', (e) => {
  e.preventDefault();
  const user = $<HTMLInputElement>('me').value.trim();
  signIn(user).catch((err) => toast(`Could not connect: ${err.message}`));
});

$('signout').addEventListener('click', async () => {
  await client?.logout();
  localStorage.removeItem('demo.me');
  location.href = location.pathname;
});

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(me);
    toast('Your ID was copied');
  } catch {
    toast(`Your ID: ${me}`);
  }
});

// ───────────────────────── dialing

function dial(input: string | string[], video: boolean) {
  const to = (Array.isArray(input) ? input : input.split(/[,\s]+/)).filter((id) => id && id !== me);
  if (to.length === 0) return toast(input.length ? 'That’s you — enter someone else’s ID' : 'Enter a user ID');
  client?.calls.invite({ to, video }).catch((err) => toast(`Call failed: ${err.message}`));
}

$('dial').addEventListener('submit', (e) => {
  e.preventDefault();
  const video = ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.dataset.kind !== 'voice';
  dial($<HTMLInputElement>('to').value.trim(), video);
});

// ───────────────────────── recent calls

async function loadRecents() {
  const list = $('recents');
  try {
    const res = await fetch('/v1/calls?limit=15', { headers: { authorization: `Bearer ${await sessionToken(me)}` } });
    const { calls } = (await res.json()) as { calls: CallInfo[] };
    list.replaceChildren();
    if (calls.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No calls yet';
      list.append(li);
      return;
    }
    for (const c of calls) list.append(recentRow(c));
  } catch {
    /* ignore */
  }
}

function recentRow(c: CallInfo) {
  const outgoing = c.caller.identity === me;
  const other = outgoing ? (c.callees[0] ?? c.caller) : c.caller;
  // Everyone else in the call, for group calls.
  const everyone = [c.caller, ...c.callees].filter((x) => x.identity !== me);
  const group = everyone.length > 1;
  const mine = c.callees.find((x) => x.identity === me);
  const missed = !outgoing && (mine?.state === 'missed' || (c.endReason === 'no_answer' && mine?.state !== 'accepted'));
  const declined = !outgoing && mine?.state === 'rejected';
  let label: string;
  let ic: Parameters<typeof icon>[0];
  if (outgoing) {
    ic = 'phoneOutgoing';
    label = c.endReason === 'rejected' ? 'Declined' : c.endReason === 'no_answer' ? 'No answer' : c.endReason === 'busy' ? 'Busy' : c.endReason === 'cancelled' ? 'Cancelled' : 'Outgoing';
  } else {
    ic = missed ? 'phoneMissed' : 'phoneIncoming';
    label = missed ? 'Missed' : declined ? 'Declined' : 'Incoming';
  }

  const li = document.createElement('li');
  if (missed) li.className = 'missed';
  const info = document.createElement('div');
  info.className = 'info';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = group ? everyone.map((x) => x.displayName).join(', ') : other.displayName;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.innerHTML = icon(ic);
  meta.append(`${label} · ${group ? 'Group ' + (c.video ? 'video' : 'voice') : c.video ? 'Video' : 'Voice'} · ${timeAgo(c.createdAt)}`);
  info.append(name, meta);
  const back = document.createElement('button');
  back.className = 'icon-btn';
  back.innerHTML = icon(c.video ? 'video' : 'phone');
  const who = group ? name.textContent : other.displayName;
  back.setAttribute('aria-label', `Call ${who}`);
  back.title = `Call ${who}`;
  back.onclick = () => dial(group ? everyone.map((x) => x.identity) : other.identity, c.video);
  li.append(avatarEl(group ? everyone.map((x) => x.displayName[0]).join(' ') : other.displayName), info, back);
  return li;
}

setInterval(() => !$('app').hidden && void loadRecents(), 60_000);

// ───────────────────────── notifications

const NOTIFY_TEXT: Record<string, string> = {
  ready: 'Calls will ring on this device even when the screen is locked or this tab is closed.',
  'needs-permission': 'Allow notifications so calls can ring when your screen is locked or this tab is closed.',
  denied: 'Notifications are blocked for this site. Turn them on in your browser’s site settings to get calls in the background.',
  'needs-https': 'Background ringing isn’t available here (needs a trusted HTTPS address). Calls still ring while this page is open.',
  'needs-home-screen': 'On iPhone/iPad: tap Share → “Add to Home Screen”, then open OpenRTC from your Home Screen to get call notifications.',
  unsupported: 'This browser doesn’t support push notifications. Calls ring only while this page is open.',
};

function updateNotifyBox() {
  if (!client) return;
  const render = (s: string) => {
    $('notify-text').textContent = NOTIFY_TEXT[s] ?? '';
    $('notify-icon').innerHTML = icon('bell');
    $('notify-box').classList.toggle('ok', s === 'ready');
    $('notify-btn').hidden = s !== 'needs-permission';
  };
  const state: string = client.calls.notificationSupport;
  render(state);
  if (state === 'ready') {
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 8000));
    void Promise.race([navigator.serviceWorker.ready, timeout]).then((reg) => {
      if (!reg) render('needs-https');
    });
  }
}

$('notify-btn').addEventListener('click', async () => {
  const result = await client?.enableNotifications();
  if (result === 'denied') toast('Notifications were blocked');
  updateNotifyBox();
});

// ───────────────────────── auto sign-in

// ?me=alice signs in directly. Opened from a call notification (?openrtcCall=…) or returning: sign back in.
const autoUser = params.get('me') ?? localStorage.getItem('demo.me');
if (autoUser) {
  $<HTMLInputElement>('me').value = autoUser;
  signIn(autoUser).catch((err) => toast(`Could not connect: ${err.message}`));
}
