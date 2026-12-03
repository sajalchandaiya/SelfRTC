import { useEffect, useState } from 'react';
import { Platform, Pressable, StatusBar, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { Call, CallEndedReason, IconName, SelfRTC } from '@selfrtc/client';
import { useActiveCall, useElapsed, useParticipants, type ParticipantTile } from './hooks';
import { Icon } from './Icon';
import { VideoView } from './VideoView';

/** The parts of react-native-incall-manager the call screen uses (pass its default export). */
export interface InCallManagerLike {
  start(opts?: { media?: 'audio' | 'video'; auto?: boolean }): void;
  stop(opts?: object): void;
  setForceSpeakerphoneOn(flag: boolean | null): void;
  startRingtone?(ringtone: string, vibratePattern?: number[] | number, iosCategory?: string, seconds?: number): void;
  stopRingtone?(): void;
}

export interface CallUIProps {
  client: SelfRTC;
  /**
   * Optional: `import InCallManager from 'react-native-incall-manager'`. Enables the speaker button,
   * routes video calls to the loudspeaker and plays a ringtone for incoming calls while the app is open.
   */
  inCallManager?: InCallManagerLike;
  /** Space kept free at the top/bottom (status bar, home indicator). Defaults suit most phones. */
  insets?: { top: number; bottom: number };
}

const END_TEXT: Record<CallEndedReason, string> = {
  hangup: 'Call ended',
  cancelled: 'Call cancelled',
  rejected: 'Call declined',
  busy: 'Busy',
  no_answer: 'No answer',
  caller_offline: 'Call ended',
  handled_elsewhere: 'Answered on another device',
  failed: 'Call failed',
};

/**
 * Drop-in call screens: incoming, outgoing, in-call (1:1 and group) and call ended.
 * Render it once, last inside your root view, so it covers your app during a call.
 */
export function CallUI({ client, inCallManager, insets }: CallUIProps) {
  const call = useActiveCall(client);
  const pad = insets ?? {
    top: Platform.OS === 'ios' ? 54 : (StatusBar.currentHeight ?? 24) + 8,
    bottom: Platform.OS === 'ios' ? 34 : 24,
  };
  useCallAudio(call, inCallManager);
  if (!call) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.root]} testID="selfrtc-call-ui">
      {call.status === 'ended' ? (
        <Ended call={call} />
      ) : call.status === 'ringing' && call.direction === 'incoming' ? (
        <Incoming call={call} pad={pad} />
      ) : (
        <InCall call={call} pad={pad} inCallManager={inCallManager} />
      )}
    </View>
  );
}

function useCallAudio(call: Call | null, icm: InCallManagerLike | undefined) {
  const status = call?.status;
  const ringingIn = status === 'ringing' && call?.direction === 'incoming';
  const inCall = status === 'connecting' || status === 'active' || (status === 'ringing' && call?.direction === 'outgoing');
  const video = call?.video ?? false;
  useEffect(() => {
    if (!icm || !ringingIn) return;
    icm.startRingtone?.('_DEFAULT_', [800, 1200], 'playback', 60);
    return () => icm.stopRingtone?.();
  }, [icm, ringingIn]);
  useEffect(() => {
    if (!icm || !inCall) return;
    icm.start({ media: video ? 'video' : 'audio' });
    icm.setForceSpeakerphoneOn(video ? true : null);
    return () => icm.stop();
  }, [icm, inCall, video]);
}

// ───────────────────────────────────────── screens

function Incoming({ call, pad }: { call: Call; pad: { top: number; bottom: number } }) {
  const name = call.info.caller.displayName || call.info.caller.identity;
  const others = call.info.callees.length - 1;
  return (
    <View style={[styles.center, { paddingTop: pad.top, paddingBottom: pad.bottom + 24 }]}>
      <View style={styles.flexCenter}>
        <Avatar name={name} size={112} />
        <Text style={styles.bigName}>{name}</Text>
        <Text style={styles.sub}>
          Incoming {call.video ? 'video' : 'voice'} call{others > 0 ? ` · with ${others} other${others > 1 ? 's' : ''}` : ''}
        </Text>
      </View>
      <View style={styles.answerRow}>
        <RoundButton testID="selfrtc-decline" icon="phoneOff" color="#ef4444" label="Decline" onPress={() => void call.reject()} />
        <RoundButton
          testID="selfrtc-accept"
          icon={call.video ? 'video' : 'phone'}
          color="#22c55e"
          label="Accept"
          onPress={() => void call.accept().catch(() => {})}
        />
      </View>
    </View>
  );
}

function InCall({ call, pad, inCallManager }: { call: Call; pad: { top: number; bottom: number }; inCallManager?: InCallManagerLike }) {
  const { local, remote } = useParticipants(call.room);
  const { width, height } = useWindowDimensions();
  const [activeSince, setActiveSince] = useState<number | undefined>(call.status === 'active' ? Date.now() : undefined);
  useEffect(() => {
    if (call.status === 'active' && !activeSince) setActiveSince(Date.now());
  }, [call.status, activeSince]);
  const elapsed = useElapsed(activeSince);

  const title = call.direction === 'outgoing' ? call.info.callees.map((c) => c.displayName || c.identity).join(', ') : call.remoteUser.displayName;
  const status =
    call.status === 'ringing'
      ? call.ringingAt.size > 0
        ? 'Ringing…'
        : 'Calling…'
      : call.status === 'connecting' || (call.status === 'active' && remote.length === 0 && !call.isGroup)
        ? 'Connecting…'
        : formatDuration(elapsed);

  // Before anyone joins: full-screen self view (video) or the callee's avatar.
  const alone = remote.length === 0;
  const controlsH = 58 + 16 + pad.bottom + 8;
  const cols = remote.length <= 2 ? 1 : 2;
  const rows = Math.ceil(remote.length / cols) || 1;
  // 1:1 fills the screen (controls float over the video); groups end above the controls.
  const gridH = remote.length <= 1 ? height : height - controlsH;
  const tileW = width / cols;
  const tileH = gridH / rows;

  return (
    <View style={StyleSheet.absoluteFill}>
      {alone ? (
        call.video && local?.video ? (
          <VideoView track={local.video} mirror style={StyleSheet.absoluteFill} />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.flexCenter]}>
            <Avatar name={title} size={112} />
          </View>
        )
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.grid]}>
          {remote.map((t) => (
            <Tile key={t.key} tile={t} width={tileW} height={tileH} tagBottom={remote.length <= 1 ? controlsH + 8 : 8} />
          ))}
        </View>
      )}

      <View style={[styles.topBar, { paddingTop: pad.top }]} pointerEvents="none">
        <Text style={styles.title} numberOfLines={1} testID="selfrtc-call-title">
          {title}
        </Text>
        <Text style={styles.status} testID="selfrtc-call-status">
          {status}
        </Text>
      </View>

      {!alone && local?.video ? (
        <View style={[styles.pip, { top: pad.top + 64 }]}>
          <VideoView track={local.video} mirror zOrder={1} style={StyleSheet.absoluteFill} />
        </View>
      ) : null}

      <Controls call={call} pad={pad} inCallManager={inCallManager} />
    </View>
  );
}

function Controls({ call, pad, inCallManager }: { call: Call; pad: { top: number; bottom: number }; inCallManager?: InCallManagerLike }) {
  const room = call.room;
  const lp = room?.localParticipant;
  const [, force] = useState(0);
  const [speaker, setSpeaker] = useState(call.video);
  const micOn = lp?.isMicrophoneEnabled ?? true;
  const camOn = lp?.isCameraEnabled ?? false;
  const toggle = async (fn: () => Promise<void> | void) => {
    try {
      await fn();
    } finally {
      force((x) => x + 1);
    }
  };
  const flip = () => {
    const track = lp?.findTrack('camera')?.mediaStreamTrack as unknown as {
      _switchCamera?: () => void;
      applyConstraints?: (c: object) => Promise<void>;
      getSettings?: () => { facingMode?: string };
    };
    if (!track) return;
    if (typeof track._switchCamera === 'function') track._switchCamera();
    else void track.applyConstraints?.({ facingMode: track.getSettings?.().facingMode === 'user' ? 'environment' : 'user' });
  };
  const end = () => void call.end();
  return (
    <View style={[styles.controls, { paddingBottom: pad.bottom }]}>
      {lp ? (
        <>
          <RoundButton
            testID="selfrtc-mic"
            small
            icon={micOn ? 'mic' : 'micOff'}
            color={micOn ? 'rgba(255,255,255,0.18)' : '#f1f5f9'}
            iconColor={micOn ? '#fff' : '#0f172a'}
            onPress={() => toggle(() => lp.setMicrophoneEnabled(!micOn))}
          />
          <RoundButton
            testID="selfrtc-camera"
            small
            icon={camOn ? 'video' : 'videoOff'}
            color={camOn ? 'rgba(255,255,255,0.18)' : '#f1f5f9'}
            iconColor={camOn ? '#fff' : '#0f172a'}
            onPress={() => toggle(() => lp.setCameraEnabled(!camOn))}
          />
          {camOn ? <RoundButton testID="selfrtc-flip" small icon="switchCamera" color="rgba(255,255,255,0.18)" onPress={flip} /> : null}
          {inCallManager ? (
            <RoundButton
              testID="selfrtc-speaker"
              small
              icon={speaker ? 'speaker' : 'earpiece'}
              color={speaker ? '#f1f5f9' : 'rgba(255,255,255,0.18)'}
              iconColor={speaker ? '#0f172a' : '#fff'}
              onPress={() => {
                inCallManager.setForceSpeakerphoneOn(!speaker);
                setSpeaker(!speaker);
              }}
            />
          ) : null}
        </>
      ) : null}
      <RoundButton testID="selfrtc-hangup" small icon="phoneOff" color="#ef4444" onPress={end} />
    </View>
  );
}

function Ended({ call }: { call: Call }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.flexCenter]}>
      <Avatar name={call.remoteUser.displayName || call.remoteUser.identity} size={96} />
      <Text style={styles.bigName}>{END_TEXT[call.endReason ?? 'hangup'] ?? 'Call ended'}</Text>
    </View>
  );
}

// ───────────────────────────────────────── pieces

function Tile({ tile, width, height, tagBottom }: { tile: ParticipantTile; width: number; height: number; tagBottom: number }) {
  return (
    <View style={[styles.tile, { width, height }]}>
      {tile.video ? (
        <VideoView track={tile.video} objectFit={tile.isScreen ? 'contain' : 'cover'} style={StyleSheet.absoluteFill} />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.flexCenter]}>
          <Avatar name={tile.displayName} size={Math.min(96, width / 3)} />
        </View>
      )}
      <View style={[styles.nameTag, { bottom: tagBottom }]}>
        {tile.micMuted ? <Icon name="micOff" size={14} /> : null}
        <Text style={styles.nameTagText} numberOfLines={1}>
          {tile.displayName}
        </Text>
      </View>
    </View>
  );
}

function RoundButton(props: {
  icon: IconName;
  color: string;
  iconColor?: string;
  label?: string;
  small?: boolean;
  testID?: string;
  onPress: () => void;
}) {
  const size = props.small ? 58 : 72;
  return (
    <View style={styles.btnWrap}>
      <Pressable
        testID={props.testID}
        accessibilityRole="button"
        accessibilityLabel={props.label ?? props.testID?.replace('selfrtc-', '')}
        onPress={props.onPress}
        style={({ pressed }) => [
          styles.btn,
          { width: size, height: size, borderRadius: size / 2, backgroundColor: props.color, opacity: pressed ? 0.75 : 1 },
        ]}
      >
        <Icon name={props.icon} size={size * 0.42} color={props.iconColor ?? '#fff'} />
      </Pressable>
      {props.label ? <Text style={styles.btnLabel}>{props.label}</Text> : null}
    </View>
  );
}

const PALETTE = ['#6366f1', '#0ea5e9', '#14b8a6', '#f59e0b', '#ec4899', '#8b5cf6', '#22c55e', '#ef4444'];

function Avatar({ name, size }: { name: string; size: number }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: PALETTE[h % PALETTE.length] }]}>
      <Text style={{ color: '#fff', fontSize: size * 0.38, fontWeight: '600' }}>{initials}</Text>
    </View>
  );
}

function formatDuration(s: number): string {
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m % 60)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

const styles = StyleSheet.create({
  root: { backgroundColor: '#0b0f17', zIndex: 1000, elevation: 1000 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'space-between' },
  flexCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  bigName: { color: '#fff', fontSize: 28, fontWeight: '600', marginTop: 20, textAlign: 'center', paddingHorizontal: 24 },
  sub: { color: 'rgba(255,255,255,0.7)', fontSize: 16, marginTop: 8 },
  answerRow: { flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'stretch', paddingHorizontal: 32 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: '#000' },
  tile: { backgroundColor: '#111827', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: '#000' },
  topBar: { position: 'absolute', left: 0, right: 0, top: 0, alignItems: 'center', paddingHorizontal: 20 },
  title: { color: '#fff', fontSize: 20, fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6 },
  status: { color: 'rgba(255,255,255,0.85)', fontSize: 14, marginTop: 4, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6 },
  pip: {
    position: 'absolute',
    right: 16,
    width: 104,
    height: 150,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#1f2937',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  controls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 14,
    paddingTop: 16,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  btnWrap: { alignItems: 'center' },
  btn: { alignItems: 'center', justifyContent: 'center' },
  btnLabel: { color: '#fff', marginTop: 8, fontSize: 14 },
  nameTag: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.5)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    maxWidth: '90%',
  },
  nameTagText: { color: '#fff', fontSize: 13 },
});
