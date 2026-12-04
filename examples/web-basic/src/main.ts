import { SelfRTC, type Room, type RemoteParticipant, type RemoteTrack } from '@selfrtc/client';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = $<HTMLFormElement>('join-form');
const controls = $('controls');
const statusEl = $('status');
const grid = $('grid');
const micBtn = $<HTMLButtonElement>('mic');
const camBtn = $<HTMLButtonElement>('cam');
const screenBtn = $<HTMLButtonElement>('screen');
// Phones' browsers can't share their screen.
screenBtn.hidden = typeof navigator.mediaDevices?.getDisplayMedia !== 'function';

$<HTMLInputElement>('name').value ||= `user-${Math.random().toString(36).slice(2, 6)}`;
const params = new URLSearchParams(location.search);
if (params.get('room')) $<HTMLInputElement>('room').value = params.get('room')!;
if (params.get('name')) $<HTMLInputElement>('name').value = params.get('name')!;

const client = new SelfRTC({ serverUrl: location.origin });
let room: Room | undefined;

function setStatus(text: string) {
  statusEl.textContent = text;
}

function tileFor(id: string, label: string): HTMLDivElement {
  let tile = document.getElementById(`tile-${id}`) as HTMLDivElement | null;
  if (!tile) {
    tile = document.createElement('div');
    tile.className = 'tile';
    tile.id = `tile-${id}`;
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    const lbl = document.createElement('div');
    lbl.className = 'label';
    tile.append(video, lbl);
    grid.append(tile);
  }
  tile.querySelector('.label')!.textContent = label;
  return tile;
}

function updateCount() {
  if (room) setStatus(`Connected to "${room.name}" — ${room.participants.size + 1} participant(s).`);
}

async function join(roomName: string, name: string, withVideo: boolean) {
  setStatus('Connecting…');
  // DEV ONLY: in a real app your own backend issues this token.
  const res = await fetch(`/dev/token?room=${encodeURIComponent(roomName)}&identity=${encodeURIComponent(name)}&name=${encodeURIComponent(name)}`);
  const { token } = await res.json();

  // `?relay=1` forces all media through TURN (to test a TURN setup).
  room = await client.joinRoom({ token, displayName: name, forceRelay: params.get('relay') === '1' });
  (window as unknown as { selfrtcRoom: Room }).selfrtcRoom = room;

  room.on('participantJoined', (p) => {
    tileFor(p.peerId, p.displayName);
    updateCount();
  });
  room.on('trackUnsubscribed', (track, p) => {
    if (track.source === 'screen') document.getElementById(`tile-${p.peerId}-screen`)?.remove();
  });
  room.on('localTrackUnpublished', (track) => {
    if (track.source === 'screen') screenBtn.textContent = 'Share screen';
  });
  room.on('participantLeft', (p) => {
    document.getElementById(`tile-${p.peerId}`)?.remove();
    document.getElementById(`tile-${p.peerId}-screen`)?.remove();
    updateCount();
  });
  room.on('trackSubscribed', (track: RemoteTrack, p: RemoteParticipant) => {
    if (track.source === 'screen') {
      // Shared screens get their own wide tile at the top.
      const tile = tileFor(`${p.peerId}-screen`, `${p.displayName}'s screen`);
      tile.classList.add('screen');
      grid.prepend(tile);
      track.attach(tile.querySelector('video')!);
      return;
    }
    const tile = tileFor(p.peerId, p.displayName);
    if (track.kind === 'video') track.attach(tile.querySelector('video')!);
    else tile.append(track.attach()); // hidden <audio>
  });
  room.on('trackMuted', (track, p) => {
    if (track.kind === 'audio') tileFor(p.peerId, `${p.displayName} (muted)`);
  });
  room.on('trackUnmuted', (track, p) => {
    if (track.kind === 'audio') tileFor(p.peerId, p.displayName);
  });
  room.on('activeSpeakerChanged', (who) => {
    document.querySelectorAll('.tile').forEach((t) => t.classList.remove('speaking'));
    if (who) document.getElementById(`tile-${who.peerId}`)?.classList.add('speaking');
  });
  room.on('disconnected', (reason) => {
    setStatus(`Disconnected (${reason}).`);
    grid.innerHTML = '';
    controls.hidden = true;
    form.hidden = false;
    room = undefined;
  });

  for (const p of room.participants.values()) tileFor(p.peerId, p.displayName);

  const tracks = await SelfRTC.createLocalTracks({ audio: true, video: withVideo });
  const me = tileFor(room.localParticipant.peerId, `${name} (you)`);
  for (const t of tracks) if (t.kind === 'video') t.attach(me.querySelector('video')!);
  await room.publish(tracks);

  form.hidden = true;
  controls.hidden = false;
  camBtn.hidden = !withVideo;
  updateCount();
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  join($<HTMLInputElement>('room').value.trim(), $<HTMLInputElement>('name').value.trim(), $<HTMLInputElement>('video').checked).catch((err) => {
    console.error(err);
    setStatus(`Failed: ${err.message ?? err}`);
  });
});

micBtn.onclick = async () => {
  const lp = room?.localParticipant;
  if (!lp) return;
  await lp.setMicrophoneEnabled(!lp.isMicrophoneEnabled);
  micBtn.textContent = lp.isMicrophoneEnabled ? 'Mute mic' : 'Unmute mic';
};
camBtn.onclick = async () => {
  const lp = room?.localParticipant;
  if (!lp) return;
  await lp.setCameraEnabled(!lp.isCameraEnabled);
  camBtn.textContent = lp.isCameraEnabled ? 'Turn camera off' : 'Turn camera on';
};
screenBtn.onclick = async () => {
  const lp = room?.localParticipant;
  if (!lp) return;
  try {
    await lp.setScreenShareEnabled(!lp.isScreenShareEnabled);
  } catch {
    /* picker cancelled */
  }
  screenBtn.textContent = lp.isScreenShareEnabled ? 'Stop sharing' : 'Share screen';
};
$('leave').onclick = () => void room?.leave();

if (params.get('autojoin')) form.requestSubmit();
