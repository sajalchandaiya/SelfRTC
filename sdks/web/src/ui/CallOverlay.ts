import type { Call, CallEndedReason } from '../calls/Call.js';
import type { CallClient } from '../calls/CallClient.js';
import { LocalParticipant, type RemoteParticipant } from '../Participant.js';
import type { Room } from '../Room.js';
import type { LocalTrack, RemoteTrack } from '../tracks.js';
import { icon } from './icons.js';

export interface CallUIOptions {
  /** Where to mount (default: document.body). */
  container?: HTMLElement;
  /** Play a ringtone for incoming calls and ringback for outgoing (default true). */
  sounds?: boolean;
}

const CSS = `
.ortc-overlay{--ortc-green:#22c55e;--ortc-red:#ef4444;position:fixed;inset:0;height:100dvh;z-index:2147483000;color:#fff;
  font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif;display:flex;flex-direction:column;overflow:hidden;
  background:radial-gradient(120% 80% at 50% 0%,#1e293b 0%,#0b1120 60%,#05070d 100%);
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  animation:ortc-fade .2s ease-out;-webkit-font-smoothing:antialiased}
@keyframes ortc-fade{from{opacity:0}to{opacity:1}}
.ortc-overlay *{box-sizing:border-box}
.ortc-center{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:24px}
.ortc-avatar{width:112px;height:112px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:40px;font-weight:600;
  letter-spacing:.5px;color:#fff;flex-shrink:0;box-shadow:0 10px 40px #0006}
.ortc-avatar.ortc-sm{width:72px;height:72px;font-size:26px}
.ortc-pulse{position:relative;margin-bottom:18px}
.ortc-pulse::before,.ortc-pulse::after{content:"";position:absolute;inset:0;border-radius:50%;border:2px solid #ffffff40;animation:ortc-ring 2s ease-out infinite}
.ortc-pulse::after{animation-delay:1s}
@keyframes ortc-ring{from{transform:scale(1);opacity:.9}to{transform:scale(1.9);opacity:0}}
.ortc-name{font-size:28px;font-weight:600;letter-spacing:-.3px}
.ortc-sub{display:flex;align-items:center;gap:6px;color:#cbd5e1;font-size:15px}
.ortc-sub svg{width:16px;height:16px}
.ortc-actions{flex-shrink:0;display:flex;gap:56px;justify-content:center;padding:28px 24px 44px}
.ortc-ctl{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:13px;color:#e2e8f0;user-select:none}
.ortc-btn{border:0;border-radius:50%;width:60px;height:60px;cursor:pointer;color:#fff;background:#ffffff1f;display:flex;align-items:center;justify-content:center;
  transition:transform .12s ease,background .15s ease;-webkit-tap-highlight-color:transparent;backdrop-filter:blur(8px)}
.ortc-btn svg{width:26px;height:26px}
.ortc-btn:hover{background:#ffffff33}.ortc-btn:active{transform:scale(.92)}
.ortc-btn:focus-visible{outline:3px solid #93c5fd;outline-offset:3px}
.ortc-btn.ortc-lg{width:72px;height:72px}.ortc-btn.ortc-lg svg{width:30px;height:30px}
.ortc-btn.ortc-red{background:var(--ortc-red)}.ortc-btn.ortc-red:hover{background:#dc2626}
.ortc-btn.ortc-green{background:var(--ortc-green);animation:ortc-nudge 1.6s ease-in-out infinite}.ortc-btn.ortc-green:hover{background:#16a34a}
.ortc-btn.ortc-off{background:#fff;color:#0f172a}
@keyframes ortc-nudge{0%,70%,100%{transform:none}75%{transform:rotate(-12deg)}80%{transform:rotate(12deg)}85%{transform:rotate(-8deg)}90%{transform:rotate(8deg)}}
.ortc-topbar{position:absolute;left:0;right:0;top:env(safe-area-inset-top);z-index:3;display:flex;flex-direction:column;align-items:center;padding:14px 16px 28px;
  background:linear-gradient(#000a,#0000);pointer-events:none;text-shadow:0 1px 3px #0008}
.ortc-topbar .ortc-title{font-weight:600;font-size:17px}
.ortc-status{font-size:14px;color:#e2e8f0;font-variant-numeric:tabular-nums}
.ortc-stage{flex:1;min-height:0;position:relative;display:flex}
.ortc-grid{flex:1;min-height:0;display:grid;gap:8px;padding:8px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));grid-auto-rows:minmax(0,1fr)}
.ortc-grid[data-count="0"],.ortc-grid[data-count="1"]{padding:0;gap:0}
.ortc-grid[data-count="1"] .ortc-tile{border-radius:0;outline:0}
.ortc-tile{position:relative;min-height:0;background:#0f172a;border-radius:16px;overflow:hidden;display:flex;align-items:center;justify-content:center;
  outline:3px solid transparent;transition:outline-color .2s}
.ortc-tile.ortc-speaking{outline-color:var(--ortc-green)}
.ortc-tile video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000}
.ortc-tile.ortc-novideo video{display:none}
.ortc-tile .ortc-tile-avatar{display:none;flex-direction:column;align-items:center;gap:10px}
.ortc-tile.ortc-novideo .ortc-tile-avatar{display:flex}
.ortc-label{position:absolute;left:10px;bottom:10px;z-index:2;display:flex;align-items:center;gap:6px;background:#0009;backdrop-filter:blur(6px);
  padding:4px 10px;border-radius:999px;font-size:13px;max-width:calc(100% - 20px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ortc-grid[data-count="1"] .ortc-label{bottom:120px;left:16px}
/* Groups: keep tiles clear of the title and the control bar; 2×2 for 3–4 people, 3 columns for 5–6 on wide screens. */
.ortc-grid:not([data-count="0"]):not([data-count="1"]){padding:calc(env(safe-area-inset-top) + 64px) 8px calc(env(safe-area-inset-bottom) + 112px)}
.ortc-grid[data-count="3"],.ortc-grid[data-count="4"],.ortc-grid[data-count="5"],.ortc-grid[data-count="6"]{grid-template-columns:repeat(2,minmax(0,1fr))}
@media (min-width:700px){.ortc-grid[data-count="5"],.ortc-grid[data-count="6"]{grid-template-columns:repeat(3,minmax(0,1fr))}}
.ortc-label svg{width:14px;height:14px;color:#fca5a5;flex-shrink:0}
.ortc-self{position:absolute;right:14px;top:calc(env(safe-area-inset-top) + 76px);z-index:4;width:min(30vw,190px);aspect-ratio:3/4;border-radius:14px;overflow:hidden;
  background:#1e293b;box-shadow:0 8px 30px #000a;border:1px solid #ffffff26}
@media (min-aspect-ratio:1/1){.ortc-self{aspect-ratio:16/10}}
.ortc-self video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1)}
.ortc-self .ortc-self-off{display:none;position:absolute;inset:0;align-items:center;justify-content:center;color:#94a3b8}
.ortc-self.ortc-novideo video{visibility:hidden}.ortc-self.ortc-novideo .ortc-self-off{display:flex}
.ortc-self-off svg{width:28px;height:28px}
.ortc-bar{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom) + 20px);transform:translateX(-50%);z-index:5;display:flex;gap:22px;
  padding:14px 22px 10px;border-radius:28px;background:#0f172acc;backdrop-filter:blur(14px);box-shadow:0 10px 40px #0008;border:1px solid #ffffff1a}
.ortc-bar .ortc-btn{width:54px;height:54px}.ortc-bar .ortc-btn svg{width:24px;height:24px}
.ortc-bar .ortc-ctl{font-size:12px}
.ortc-ended .ortc-avatar{filter:grayscale(.6);opacity:.8}
.ortc-avatar.ortc-group svg{width:46%;height:46%}
.ortc-with{color:#94a3b8;font-size:14px;max-width:min(90vw,420px)}
.ortc-btn.ortc-on{background:#3b82f6}.ortc-btn.ortc-on:hover{background:#2563eb}
.ortc-tile.ortc-pending{background:#111827}
.ortc-tile.ortc-pending .ortc-tile-avatar{display:flex}
.ortc-tile.ortc-pending .ortc-avatar{opacity:.55;animation:ortc-breathe 1.8s ease-in-out infinite}
@keyframes ortc-breathe{50%{opacity:.9}}
.ortc-tile .ortc-tile-status{font-size:13px;color:#94a3b8}
.ortc-spotlight{display:none;position:relative;flex:1;min-height:0;min-width:0;background:#000;border-radius:14px;overflow:hidden}
.ortc-spotlight video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.ortc-stage.ortc-screen-mode{gap:8px;padding:calc(env(safe-area-inset-top) + 64px) 8px calc(env(safe-area-inset-bottom) + 112px);flex-direction:column}
.ortc-stage.ortc-screen-mode .ortc-spotlight{display:block}
.ortc-stage.ortc-screen-mode .ortc-grid{flex:none;height:104px;padding:0;gap:8px;grid-template-columns:none;grid-auto-flow:column;
  grid-auto-columns:150px;grid-template-rows:100%;overflow-x:auto;justify-content:start}
.ortc-stage.ortc-screen-mode .ortc-grid .ortc-tile{border-radius:12px}
.ortc-stage.ortc-screen-mode .ortc-grid .ortc-label{bottom:6px;left:6px;font-size:12px}
.ortc-stage.ortc-screen-mode .ortc-grid .ortc-avatar{width:44px;height:44px;font-size:17px}
.ortc-stage.ortc-screen-mode .ortc-grid .ortc-tile-status{display:none}
@media (min-width:900px){
  .ortc-stage.ortc-screen-mode{flex-direction:row;padding-right:12px}
  .ortc-stage.ortc-screen-mode .ortc-grid{height:auto;width:220px;grid-auto-flow:row;grid-auto-columns:auto;grid-template-columns:100%;
    grid-template-rows:none;grid-auto-rows:136px;overflow-x:hidden;overflow-y:auto;align-content:start}
  .ortc-stage.ortc-screen-mode ~ .ortc-self{display:none}
}
.ortc-banner{position:absolute;left:50%;top:calc(env(safe-area-inset-top) + 62px);transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:10px;
  background:#2563ebee;backdrop-filter:blur(8px);padding:6px 6px 6px 14px;border-radius:999px;font-size:14px;box-shadow:0 6px 24px #0007;white-space:nowrap}
.ortc-banner svg{width:16px;height:16px}
.ortc-banner .ortc-banner-text{display:flex;flex-direction:column;line-height:1.25}
.ortc-banner small{font-size:12px;opacity:.85;white-space:normal}
.ortc-notice{position:absolute;left:50%;top:calc(env(safe-area-inset-top) + 62px);transform:translateX(-50%);z-index:7;width:max-content;max-width:min(92vw,420px);
  background:#111827f2;border:1px solid #ffffff26;border-radius:14px;padding:10px 14px;font-size:14px;box-shadow:0 8px 30px #0008;animation:ortc-fade .2s}
.ortc-banner button{border:0;border-radius:999px;background:#fff;color:#1d4ed8;font:inherit;font-weight:600;padding:4px 12px;cursor:pointer}
.ortc-sheet-bg{position:absolute;inset:0;z-index:10;background:#0008;display:flex;align-items:flex-end;justify-content:center;animation:ortc-fade .15s}
.ortc-sheet{width:min(100%,440px);background:#111827;border:1px solid #ffffff1a;border-radius:22px 22px 0 0;padding:20px 20px calc(env(safe-area-inset-bottom) + 20px);
  display:flex;flex-direction:column;gap:12px;box-shadow:0 -10px 40px #0008}
@media (min-width:600px){.ortc-sheet-bg{align-items:center}.ortc-sheet{border-radius:22px}}
.ortc-sheet h3{margin:0;font-size:18px;font-weight:600}
.ortc-sheet p{margin:0;color:#94a3b8;font-size:14px}
.ortc-sheet input{width:100%;font:inherit;color:#fff;background:#1f2937;border:1px solid #374151;border-radius:12px;padding:12px 14px;outline:none}
.ortc-sheet input:focus{border-color:#3b82f6}
.ortc-sheet .ortc-err{color:#fca5a5;font-size:13px;min-height:1em}
.ortc-sheet .ortc-row{display:flex;gap:10px}
.ortc-sheet .ortc-row button{flex:1;border:0;border-radius:12px;padding:12px;font:inherit;font-weight:600;cursor:pointer;color:#fff;background:#374151}
.ortc-sheet .ortc-row button.ortc-primary{background:var(--ortc-green)}
.ortc-sheet .ortc-row button:disabled{opacity:.6;cursor:default}
@media (max-width:440px){.ortc-bar{gap:10px;padding:12px 14px 8px}.ortc-bar .ortc-btn{width:50px;height:50px}.ortc-actions{gap:40px}}
@media (prefers-reduced-motion:reduce){.ortc-pulse::before,.ortc-pulse::after,.ortc-btn.ortc-green{animation:none}}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function initials(name: string): string {
  return (
    name
      .split(/[\s._-]+/)
      .filter(Boolean)
      .map((p) => p[0] ?? '')
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?'
  );
}

/** Stable, pleasant color per name. */
function avatarColor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `linear-gradient(135deg,hsl(${hue} 70% 55%),hsl(${(hue + 40) % 360} 70% 42%))`;
}

function avatar(name: string, small = false): HTMLDivElement {
  const a = el('div', small ? 'ortc-avatar ortc-sm' : 'ortc-avatar', initials(name));
  a.style.background = avatarColor(name);
  a.setAttribute('aria-hidden', 'true');
  return a;
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const END_TEXT: Record<CallEndedReason, string> = {
  cancelled: 'Call cancelled',
  rejected: 'Call declined',
  busy: 'User is busy',
  no_answer: 'No answer',
  hangup: 'Call ended',
  caller_offline: 'Call ended',
  handled_elsewhere: 'Answered on another device',
  failed: 'Call failed',
};

/** Control button with icon + caption. */
function control(action: string, iconName: Parameters<typeof icon>[0], label: string, extraClass = ''): { wrap: HTMLDivElement; btn: HTMLButtonElement; caption: HTMLSpanElement } {
  const wrap = el('div', 'ortc-ctl');
  const btn = el('button', `ortc-btn ${extraClass}`.trim());
  btn.type = 'button';
  btn.dataset.action = action;
  btn.setAttribute('aria-label', label);
  btn.innerHTML = icon(iconName);
  const caption = el('span', '', label);
  wrap.append(btn, caption);
  return { wrap, btn, caption };
}

function setControl(c: { btn: HTMLButtonElement; caption: HTMLSpanElement }, iconName: Parameters<typeof icon>[0], label: string, off: boolean): void {
  c.btn.innerHTML = icon(iconName);
  c.btn.setAttribute('aria-label', label);
  c.btn.setAttribute('aria-pressed', String(off));
  c.btn.classList.toggle('ortc-off', off);
  c.caption.textContent = label;
}

/** Simple synthesized tones (no audio files to host). */
class Tones {
  private ctx?: AudioContext;
  private timer?: ReturnType<typeof setInterval>;

  play(kind: 'ring' | 'ringback'): void {
    this.stop();
    try {
      this.ctx ??= new AudioContext();
      const ctx = this.ctx;
      const tone = (freq: number, start: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, ctx.currentTime + start);
        gain.gain.linearRampToValueAtTime(0.1, ctx.currentTime + start + 0.03);
        gain.gain.setValueAtTime(0.1, ctx.currentTime + start + dur - 0.05);
        gain.gain.linearRampToValueAtTime(0, ctx.currentTime + start + dur);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + dur + 0.05);
      };
      const pattern =
        kind === 'ring'
          ? () => {
              // Two-note "ding-dong" twice.
              tone(880, 0, 0.35);
              tone(660, 0.4, 0.35);
              tone(880, 0.9, 0.35);
              tone(660, 1.3, 0.35);
            }
          : () => {
              tone(440, 0, 1.2);
              tone(480, 0, 1.2);
            };
      pattern();
      this.timer = setInterval(pattern, kind === 'ring' ? 2600 : 4000);
    } catch {
      /* autoplay restrictions — silent ringing is acceptable */
    }
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}

/**
 * Drop-in call UI: incoming screen (accept/decline + ringtone), outgoing screen (cancel + ringback),
 * in-call screen (video grid, self view, mute / camera / hang up, call timer). Returns an unmount function.
 */
export function mountCallUI(calls: CallClient, opts: CallUIOptions = {}): () => void {
  const container = opts.container ?? document.body;
  const style = el('style');
  style.textContent = CSS;
  document.head.append(style);
  const tones = new Tones();
  const activeSince = new WeakMap<Call, number>();
  let current: { call: Call; root: HTMLElement; cleanup: (() => void)[] } | undefined;

  const close = () => {
    tones.stop();
    current?.cleanup.forEach((f) => f());
    current?.root.remove();
    current = undefined;
  };

  const show = (call: Call) => {
    if (current && current.call.status !== 'ended' && call.direction === 'outgoing') void current.call.end();
    close();
    const root = el('div', 'ortc-overlay');
    root.dataset.openrtcCall = call.id;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    container.append(root);
    current = { call, root, cleanup: [] };
    const off = (f: () => void) => current?.cleanup.push(f);

    let renderCleanup: (() => void)[] = [];
    off(() => renderCleanup.forEach((f) => f()));
    const render = () => {
      if (current?.call !== call) return;
      renderCleanup.forEach((f) => f());
      renderCleanup = [];
      root.replaceChildren();
      root.classList.remove('ortc-ended');
      if (call.status === 'active' && !activeSince.has(call)) activeSince.set(call, Date.now());

      if (call.status === 'ended') {
        tones.stop();
        root.classList.add('ortc-ended');
        const since = activeSince.get(call);
        const text = END_TEXT[call.endReason ?? 'hangup'] + (since && call.endReason === 'hangup' ? ` · ${formatDuration(Date.now() - since)}` : '');
        root.append(centerBlock(callTitle(call, calls.identity), text, undefined, false, call.isGroup));
        setTimeout(() => current?.call === call && close(), 1500);
        return;
      }

      if (call.status === 'ringing' && call.direction === 'incoming') {
        if (opts.sounds !== false) tones.play('ring');
        const kind = call.video ? 'video' : 'voice';
        const block = centerBlock(
          call.info.caller.displayName,
          call.isGroup ? `Incoming group ${kind} call` : `Incoming ${kind} call`,
          call.video ? 'video' : 'phone',
          true,
        );
        if (call.isGroup) {
          const others = otherNames(call, calls.identity).filter((n) => n !== call.info.caller.displayName);
          if (others.length) block.append(el('div', 'ortc-with', `with ${joinNames(others)}`));
        }
        const actions = el('div', 'ortc-actions');
        const decline = control('decline', 'phoneOff', 'Decline', 'ortc-red ortc-lg');
        const accept = control('accept', call.video ? 'video' : 'phone', 'Accept', 'ortc-green ortc-lg');
        decline.btn.onclick = () => void call.reject();
        accept.btn.onclick = () => {
          for (const other of calls.active) if (other !== call) void other.end();
          void call.accept().catch(() => {});
        };
        actions.append(decline.wrap, accept.wrap);
        root.append(block, actions);
        accept.btn.focus();
        return;
      }

      tones.stop();
      if (call.status === 'ringing' && call.direction === 'outgoing' && opts.sounds !== false) tones.play('ringback');
      renderInCall(call, calls, root, (f) => renderCleanup.push(f), () => activeSince.get(call));
    };

    off(call.on('statusChanged', render));
    off(
      call.on('ringing', () => {
        const sub = root.querySelector('.ortc-status');
        if (sub) sub.textContent = 'Ringing…';
      }),
    );
    off(call.on('roomJoined', () => render()));
    render();
  };

  const offStarted = calls.on('callStarted', show);
  return () => {
    offStarted();
    close();
    style.remove();
  };
}

function centerBlock(name: string, sub: string, subIcon?: Parameters<typeof icon>[0], pulse = false, group = false): HTMLElement {
  const c = el('div', 'ortc-center');
  const a = group ? groupAvatar() : avatar(name);
  if (pulse) {
    const wrap = el('div', 'ortc-pulse');
    wrap.style.borderRadius = '50%';
    wrap.append(a);
    c.append(wrap);
  } else {
    c.append(a);
  }
  const subEl = el('div', 'ortc-sub');
  if (subIcon) subEl.innerHTML = icon(subIcon);
  subEl.append(document.createTextNode(sub));
  c.append(el('div', 'ortc-name', name), subEl);
  return c;
}

function groupAvatar(): HTMLDivElement {
  const a = el('div', 'ortc-avatar ortc-group');
  a.style.background = 'linear-gradient(135deg,#6366f1,#0ea5e9)';
  a.innerHTML = icon('users');
  a.setAttribute('aria-hidden', 'true');
  return a;
}

/** Everyone in the call except me (caller first), skipping people who declined. */
function otherNames(call: Call, me?: string): string[] {
  const people = [
    { ...call.info.caller, state: 'accepted' },
    ...call.info.callees,
  ].filter((p) => p.identity !== me && !['rejected', 'busy'].includes(p.state));
  return people.map((p) => p.displayName);
}

function joinNames(names: string[], max = 3): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length > max) return `${names.slice(0, max - 1).join(', ')} and ${names.length - (max - 1)} others`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function callTitle(call: Call, me?: string): string {
  return call.isGroup ? joinNames(otherNames(call, me)) || 'Group call' : call.remoteUser.displayName;
}

function renderInCall(call: Call, calls: CallClient, root: HTMLElement, off: (f: () => void) => void, activeSince: () => number | undefined): void {
  const me = calls.identity;
  const topbar = el('div', 'ortc-topbar');
  const title = el('div', 'ortc-title', callTitle(call, me));
  const status = el('div', 'ortc-status', statusText(call));
  topbar.append(title, status);

  const stage = el('div', 'ortc-stage');
  const spotlight = el('div', 'ortc-spotlight');
  const spotLabel = el('div', 'ortc-label');
  spotlight.append(spotLabel);
  const grid = el('div', 'ortc-grid');
  grid.dataset.count = '0';
  stage.append(spotlight, grid);

  const self = el('div', 'ortc-self');
  self.hidden = !call.video;
  const selfVideo = el('video');
  selfVideo.muted = true;
  selfVideo.autoplay = true;
  selfVideo.playsInline = true;
  const selfOff = el('div', 'ortc-self-off');
  selfOff.innerHTML = icon('videoOff');
  self.append(selfVideo, selfOff);

  const banner = el('div', 'ortc-banner');
  banner.hidden = true;
  banner.innerHTML = icon('monitorUp');
  const stopShare = el('button', '', 'Stop');
  stopShare.type = 'button';
  const bannerText = el('span', 'ortc-banner-text', "You're sharing your screen");
  // Phone browsers stop capturing as soon as the browser leaves the screen; say so up front.
  if (isMobileBrowser()) bannerText.append(el('small', '', 'Leaving the browser will stop sharing'));
  banner.append(bannerText, stopShare);

  const bar = el('div', 'ortc-bar');
  const mic = control('mic', 'mic', 'Mute');
  const cam = control('camera', 'video', 'Camera');
  const share = control('screen', 'monitorUp', 'Share');
  const add = control('add', 'userPlus', 'Add');
  const hang = control('hangup', 'phoneOff', call.status === 'ringing' ? 'Cancel' : 'End', 'ortc-red');
  cam.wrap.hidden = !call.video;
  share.wrap.hidden = !LocalParticipant.canShareScreen;
  bar.append(mic.wrap, cam.wrap, share.wrap, add.wrap, hang.wrap);
  root.append(stage, topbar, self, banner, bar);
  hang.btn.onclick = () => void call.end();
  add.btn.onclick = () => openAddSheet(root, call, off);

  // Call timer.
  const tick = () => {
    const since = activeSince();
    if (since && call.status === 'active') status.textContent = formatDuration(Date.now() - since);
  };
  const timer = setInterval(tick, 1000);
  off(() => clearInterval(timer));
  tick();

  const room: Room | undefined = call.room;
  if (!room) {
    add.wrap.hidden = true;
    share.wrap.hidden = true;
    grid.append(call.isGroup ? centerBlock(callTitle(call, me), '', undefined, true, true) : centerBlock(call.remoteUser.displayName, ''));
    return;
  }

  const lp: LocalParticipant = room.localParticipant;
  const syncControls = () => {
    const micTrack = lp.findTrack('microphone');
    const micOff = !!micTrack && !lp.isMicrophoneEnabled;
    setControl(mic, micOff ? 'micOff' : 'mic', micOff ? 'Unmute' : 'Mute', micOff);
    const camOff = !!lp.findTrack('camera') && !lp.isCameraEnabled;
    setControl(cam, camOff ? 'videoOff' : 'video', camOff ? 'Camera on' : 'Camera', camOff);
    self.classList.toggle('ortc-novideo', camOff || !lp.findTrack('camera'));
    const sharing = lp.isScreenShareEnabled;
    setControl(share, sharing ? 'monitorOff' : 'monitorUp', sharing ? 'Stop' : 'Share', false);
    share.btn.classList.toggle('ortc-on', sharing);
    banner.hidden = !sharing;
  };
  mic.btn.onclick = async () => {
    await lp.setMicrophoneEnabled(!lp.isMicrophoneEnabled);
    syncControls();
  };
  cam.btn.onclick = async () => {
    await lp.setCameraEnabled(!lp.isCameraEnabled);
    syncControls();
  };
  // Tell the user why sharing ended if the browser stopped it (e.g. they switched apps on a phone).
  let stoppingByUser = false;
  const notice = (text: string) => {
    root.querySelector('.ortc-notice')?.remove();
    const n = el('div', 'ortc-notice', text);
    n.setAttribute('role', 'status');
    root.append(n);
    const t = setTimeout(() => n.remove(), 6000);
    off(() => clearTimeout(t));
  };
  off(
    room.on('localTrackUnpublished', (track) => {
      if (track.source !== 'screen' || stoppingByUser) return;
      const text = isMobileBrowser()
        ? 'Screen sharing stopped because you left the browser. Phone browsers can only share while they are open; use the mobile app to share other apps.'
        : 'Screen sharing stopped.';
      if (document.hidden) {
        const show = () => {
          if (document.hidden) return;
          document.removeEventListener('visibilitychange', show);
          notice(text);
        };
        document.addEventListener('visibilitychange', show);
        off(() => document.removeEventListener('visibilitychange', show));
      } else {
        notice(text);
      }
    }),
  );
  const toggleShare = async () => {
    stoppingByUser = lp.isScreenShareEnabled;
    try {
      await lp.setScreenShareEnabled(!lp.isScreenShareEnabled);
    } catch {
      /* user closed the picker */
    }
    stoppingByUser = false;
    syncControls();
  };
  share.btn.onclick = toggleShare;
  stopShare.onclick = toggleShare;

  // ── participant tiles (remote people in the room + invited people still ringing)
  const tiles = new Map<string, HTMLElement>();
  const pending = new Map<string, HTMLElement>();
  const placeholder = centerBlock(call.remoteUser.displayName, '', undefined, call.status === 'ringing');
  placeholder.style.gridColumn = '1 / -1';
  const updateCount = () => {
    const n = tiles.size + pending.size;
    grid.dataset.count = String(n);
    placeholder.remove();
    if (n === 0) grid.append(placeholder);
  };

  const makeTile = (name: string): HTMLElement => {
    const t = el('div', 'ortc-tile ortc-novideo');
    const av = el('div', 'ortc-tile-avatar');
    av.append(avatar(name, tiles.size + pending.size > 0));
    const label = el('div', 'ortc-label');
    const micOffIcon = el('span', 'ortc-micoff');
    micOffIcon.innerHTML = icon('micOff');
    micOffIcon.hidden = true;
    label.append(micOffIcon, document.createTextNode(name));
    t.append(av, label);
    return t;
  };

  const syncPending = () => {
    const inRoom = new Set([...room.participants.values()].map((p) => p.identity));
    const want = new Map<string, string>();
    if (call.isGroup) {
      for (const c of call.info.callees) {
        if (c.identity !== me && !inRoom.has(c.identity) && (c.state === 'pending' || c.state === 'ringing')) {
          want.set(c.identity, c.state === 'ringing' ? 'Ringing…' : 'Calling…');
        }
      }
    }
    for (const [id, t] of pending) {
      if (!want.has(id)) {
        t.remove();
        pending.delete(id);
      }
    }
    for (const [id, text] of want) {
      let t = pending.get(id);
      if (!t) {
        const name = call.info.callees.find((c) => c.identity === id)?.displayName ?? id;
        t = makeTile(name);
        t.classList.add('ortc-pending');
        t.querySelector('.ortc-tile-avatar')?.append(el('div', 'ortc-tile-status'));
        pending.set(id, t);
        grid.append(t);
      }
      const st = t.querySelector('.ortc-tile-status');
      if (st) st.textContent = text;
    }
    title.textContent = callTitle(call, me);
    updateCount();
  };

  const tileFor = (p: RemoteParticipant) => {
    let t = tiles.get(p.peerId);
    if (!t) {
      t = makeTile(p.displayName);
      t.dataset.peer = p.peerId;
      tiles.set(p.peerId, t);
      grid.append(t);
      syncPending();
    }
    return t;
  };
  const refreshTileState = (p: RemoteParticipant) => {
    const t = tiles.get(p.peerId);
    if (!t) return;
    const tracks = [...p.tracks.values()];
    const video = tracks.find((x) => x.kind === 'video' && x.source !== 'screen');
    const audio = tracks.find((x) => x.kind === 'audio' && x.source === 'microphone');
    t.classList.toggle('ortc-novideo', !video || video.muted);
    const micOff = t.querySelector<HTMLElement>('.ortc-micoff');
    if (micOff) micOff.hidden = !audio?.muted;
  };

  // ── screen shares from others: shown large in the spotlight (latest one wins)
  const screens: { track: RemoteTrack; p: RemoteParticipant }[] = [];
  const syncSpotlight = () => {
    const top = screens[screens.length - 1];
    spotlight.querySelector('video')?.remove();
    stage.classList.toggle('ortc-screen-mode', !!top);
    if (!top) return;
    spotlight.prepend(top.track.attach());
    spotLabel.textContent = `${top.p.displayName} is presenting`;
  };

  const attach = (track: RemoteTrack, p: RemoteParticipant) => {
    const t = tileFor(p);
    if (track.source === 'screen') {
      screens.push({ track, p });
      syncSpotlight();
      return;
    }
    if (track.kind === 'video') {
      t.querySelector('video')?.remove();
      t.prepend(track.attach());
    } else {
      const a = track.attach();
      a.hidden = true;
      t.append(a);
    }
    refreshTileState(p);
  };
  const detach = (track: RemoteTrack, p: RemoteParticipant) => {
    const i = screens.findIndex((s) => s.track === track);
    for (const e of track.detach()) e.remove();
    if (i >= 0) {
      screens.splice(i, 1);
      syncSpotlight();
    }
    refreshTileState(p);
  };
  const attachLocal = (track: LocalTrack) => {
    if (track.kind === 'video' && track.source === 'camera') track.attach(selfVideo);
    syncControls();
  };

  for (const p of room.participants.values()) {
    tileFor(p);
    for (const t of p.tracks.values()) attach(t, p);
  }
  for (const t of lp.tracks.values()) attachLocal(t);
  syncPending();
  syncControls();

  off(room.on('participantJoined', (p) => void tileFor(p)));
  off(
    room.on('participantLeft', (p) => {
      for (let i = screens.length - 1; i >= 0; i--) if (screens[i]!.p === p) screens.splice(i, 1);
      syncSpotlight();
      tiles.get(p.peerId)?.remove();
      tiles.delete(p.peerId);
      syncPending();
    }),
  );
  off(room.on('trackSubscribed', attach));
  off(room.on('trackUnsubscribed', detach));
  off(room.on('trackMuted', (_t, p) => refreshTileState(p)));
  off(room.on('trackUnmuted', (_t, p) => refreshTileState(p)));
  off(
    room.on('activeSpeakerChanged', (who) => {
      for (const [id, t] of tiles) t.classList.toggle('ortc-speaking', tiles.size > 1 && who?.peerId === id);
    }),
  );
  off(room.on('localTrackPublished', attachLocal));
  off(room.on('localTrackUnpublished', () => syncControls()));
  off(call.on('updated', syncPending));
  off(call.on('statusChanged', () => (status.textContent = statusText(call))));
}

/** Bottom sheet to ring more people into the call. */
function openAddSheet(root: HTMLElement, call: Call, off: (f: () => void) => void): void {
  root.querySelector('.ortc-sheet-bg')?.remove();
  const bg = el('div', 'ortc-sheet-bg');
  const sheet = el('form', 'ortc-sheet');
  sheet.noValidate = true;
  const input = el('input');
  input.placeholder = 'User IDs, e.g. carol, dave';
  input.autocomplete = 'off';
  input.autocapitalize = 'none';
  input.enterKeyHint = 'send';
  input.setAttribute('aria-label', 'User IDs to add');
  const err = el('div', 'ortc-err');
  const row = el('div', 'ortc-row');
  const cancel = el('button', '', 'Cancel');
  cancel.type = 'button';
  const ok = el('button', 'ortc-primary', 'Ring');
  ok.type = 'submit';
  row.append(cancel, ok);
  sheet.append(el('h3', '', 'Add people'), el('p', '', 'They will get an incoming call and can join this call.'), input, err, row);
  bg.append(sheet);
  root.append(bg);
  const close = () => bg.remove();
  off(close);
  // Note: no `&&` shortcut here: an on* handler returning false cancels the click (and the form submit).
  bg.addEventListener('click', (e) => {
    if (e.target === bg) close();
  });
  cancel.onclick = close;
  sheet.onsubmit = async (e) => {
    e.preventDefault();
    const ids = input.value.split(/[,\s]+/).filter(Boolean);
    if (ids.length === 0) {
      err.textContent = 'Enter at least one user ID.';
      return;
    }
    ok.disabled = true;
    err.textContent = '';
    try {
      await call.addParticipants(ids);
      close();
    } catch (ex) {
      err.textContent = (ex as Error).message || 'Could not add people.';
      ok.disabled = false;
    }
  };
  setTimeout(() => input.focus(), 50);
}

function isMobileBrowser(): boolean {
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return uaData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

function statusText(call: Call): string {
  if (call.status === 'ringing') {
    if (call.direction === 'incoming') return 'Incoming call';
    return call.ringingAt.size > 0 ? 'Ringing…' : 'Calling…';
  }
  if (call.status === 'connecting') return 'Connecting…';
  return '00:00';
}
