import { useEffect, useReducer, useState } from 'react';
import type { Call, LocalTrack, RemoteTrack, Room, SelfRTC, SessionState } from '@selfrtc/client';

/** The call to show: the newest call that is not over (an ended call stays for `keepEndedMs`). */
export function useActiveCall(client: SelfRTC, keepEndedMs = 1500): Call | null {
  const [call, setCall] = useState<Call | null>(() => client.calls.active[0] ?? null);
  const [, rerender] = useReducer((x: number) => x + 1, 0);

  useEffect(() => client.calls.on('callStarted', (c) => setCall(c)), [client]);

  useEffect(() => {
    if (!call) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const offs = [
      call.on('statusChanged', rerender),
      call.on('updated', rerender),
      call.on('ringing', rerender),
      call.on('roomJoined', rerender),
      call.on('ended', () => {
        timer = setTimeout(() => setCall((cur) => (cur === call ? (client.calls.active[0] ?? null) : cur)), keepEndedMs);
      }),
    ];
    if (call.status === 'ended') timer = setTimeout(() => setCall((cur) => (cur === call ? null : cur)), keepEndedMs);
    return () => {
      offs.forEach((off) => off());
      clearTimeout(timer);
    };
  }, [call, client, keepEndedMs]);

  return call;
}

/** Connection state of the calling service. */
export function useSessionState(client: SelfRTC): SessionState {
  const [state, setState] = useState<SessionState>(client.calls.state);
  useEffect(() => client.calls.on('connectionStateChanged', setState), [client]);
  return state;
}

export interface ParticipantTile {
  key: string;
  identity: string;
  displayName: string;
  isLocal: boolean;
  /** Camera (or screen, when sharing) video, if on. */
  video?: LocalTrack | RemoteTrack;
  isScreen: boolean;
  micMuted: boolean;
}

/** Everyone in a room as render-ready tiles (re-renders on joins, leaves, mutes and new tracks). */
export function useParticipants(room: Room | null | undefined): { local?: ParticipantTile; remote: ParticipantTile[] } {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (!room) return;
    const events = [
      'participantJoined',
      'participantLeft',
      'trackSubscribed',
      'trackUnsubscribed',
      'trackMuted',
      'trackUnmuted',
      'localTrackPublished',
      'localTrackUnpublished',
    ] as const;
    const offs = events.map((e) => room.on(e, rerender));
    return () => offs.forEach((off) => off());
  }, [room]);

  if (!room) return { remote: [] };
  const lp = room.localParticipant;
  const localCam = lp.findTrack('camera');
  const local: ParticipantTile = {
    key: 'local',
    identity: lp.identity,
    displayName: lp.displayName || lp.identity,
    isLocal: true,
    video: localCam && !localCam.muted ? localCam : undefined,
    isScreen: false,
    micMuted: !lp.isMicrophoneEnabled,
  };
  const remote = [...room.participants.values()].map((p): ParticipantTile => {
    const tracks = [...p.tracks.values()];
    const screen = tracks.find((t) => t.source === 'screen' && !t.muted);
    const cam = tracks.find((t) => t.source === 'camera' && !t.muted);
    const mic = tracks.find((t) => t.source === 'microphone');
    return {
      key: p.peerId,
      identity: p.identity,
      displayName: p.displayName || p.identity,
      isLocal: false,
      video: screen ?? cam,
      isScreen: !!screen,
      micMuted: !mic || mic.muted,
    };
  });
  return { local, remote };
}

/** Seconds since `since` (updates every second while `since` is set). */
export function useElapsed(since: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
}
