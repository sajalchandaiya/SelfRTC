import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Settings,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import InCallManager from 'react-native-incall-manager';
import RNCallKeep from 'react-native-callkeep';
import VoipPushNotification from 'react-native-voip-push-notification';
import { RTCAudioSession } from 'react-native-webrtc';
import { CallUI, SelfRTCBackground, createSelfRTC, setupNativeCalling, useSessionState, type SelfRTC } from '@selfrtc/react-native';

// Prefill: `SELFRTC_SERVER=https://192.168.1.20:7880 npm start` is not available in RN, so edit here
// or type it on the sign-in screen. The Android emulator reaches your computer at 10.0.2.2.
const DEFAULT_SERVER = Platform.OS === 'android' ? 'http://10.0.2.2:7880' : 'http://localhost:7880';
const APP_NAME = 'SelfRTC Example';

type Session = { server: string; identity: string; name: string };

/** Demo only: the server's dev endpoint (SELFRTC_DEV_MODE=true). Your backend mints tokens in production. */
async function devToken(s: Session): Promise<string> {
  const q = `identity=${encodeURIComponent(s.identity)}&name=${encodeURIComponent(s.name || s.identity)}`;
  const res = await fetch(`${s.server.replace(/\/+$/, '')}/dev/token?${q}`);
  if (!res.ok) throw new Error(`token request failed: ${res.status}`);
  return ((await res.json()) as { token: string }).token;
}

async function askPermissions() {
  if (Platform.OS !== 'android') return;
  const p = PermissionsAndroid.PERMISSIONS;
  const wanted: Array<(typeof p)[keyof typeof p]> = [p.CAMERA, p.RECORD_AUDIO];
  if (Number(Platform.Version) >= 33) wanted.push(p.POST_NOTIFICATIONS);
  if (Number(Platform.Version) >= 31) wanted.push(p.BLUETOOTH_CONNECT);
  await PermissionsAndroid.requestMultiple(wanted);
}

function parseLink(url: string | null | undefined): { path: string; params: Record<string, string> } | null {
  if (!url) return null;
  const m = /^selfrtcexample:\/\/([^?]*)\??(.*)$/.exec(url);
  if (!m) return null;
  const params: Record<string, string> = {};
  for (const kv of (m[2] ?? '').split('&').filter(Boolean)) {
    const [k, v = ''] = kv.split('=');
    params[decodeURIComponent(k!)] = decodeURIComponent(v);
  }
  return { path: m[1] ?? '', params };
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [client, setClient] = useState<SelfRTC | null>(null);
  const [loaded, setLoaded] = useState(false);
  const pendingCall = useRef<{ to: string[]; video: boolean } | null>(null);

  // Restore the last sign-in.
  useEffect(() => {
    AsyncStorage.getItem('example.session')
      .then((raw) => raw && setSession(JSON.parse(raw)))
      .finally(() => setLoaded(true));
  }, []);

  // Create one client per signed-in user, connect it, and hook up native ringing.
  useEffect(() => {
    if (!session) return;
    const c = createSelfRTC({ serverUrl: session.server, displayName: session.name, tokenProvider: () => devToken(session) });
    let messaging: object | undefined;
    if (Platform.OS === 'android') {
      try {
        messaging = require('@react-native-firebase/messaging');
      } catch {
        /* Firebase not installed */
      }
    }
    const cleanup = setupNativeCalling(c, {
      callKeep: RNCallKeep,
      appName: APP_NAME,
      messaging,
      voipPush: Platform.OS === 'ios' ? VoipPushNotification : undefined,
      rtcAudioSession: Platform.OS === 'ios' ? RTCAudioSession : undefined,
    });
    setClient(c);
    void askPermissions().then(() => c.connect().catch((err) => console.warn('[example] connect failed', err)));
    return () => {
      cleanup();
      c.disconnect();
      setClient(null);
    };
  }, [session]);

  const signIn = useCallback(async (s: Session) => {
    await AsyncStorage.setItem('example.session', JSON.stringify(s));
    setSession(s);
  }, []);

  const signOut = useCallback(async () => {
    await client?.logout().catch(() => {});
    await AsyncStorage.removeItem('example.session');
    setSession(null);
  }, [client]);

  // Deep links (handy for testing on simulators):
  //   selfrtcexample://signin?server=http://10.0.2.2:7880&identity=alice&name=Alice
  //   selfrtcexample://call?to=bob&video=1
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      const link = parseLink(url);
      if (!link) return;
      if (link.path === 'signin' && link.params.identity) {
        void signIn({ server: link.params.server || DEFAULT_SERVER, identity: link.params.identity, name: link.params.name || link.params.identity });
      } else if (link.path === 'call' && link.params.to) {
        pendingCall.current = { to: link.params.to.split(','), video: link.params.video !== '0' };
      }
    };
    void Linking.getInitialURL().then(handle);
    // iOS simulator testing without the "Open in…?" prompt:
    //   xcrun simctl launch booted dev.selfrtc.rnexample -selfrtcLink 'selfrtcexample://call?to=bob'
    if (Platform.OS === 'ios') handle(Settings.get('selfrtcLink') as string | undefined);
    const sub = Linking.addEventListener('url', (e) => handle(e.url));
    return () => sub.remove();
  }, [signIn]);

  const state = client ? client.calls.state : 'disconnected';
  useEffect(() => {
    if (!client) return;
    const tryPending = () => {
      const p = pendingCall.current;
      if (p && client.calls.state === 'connected') {
        pendingCall.current = null;
        void client.calls.invite({ to: p.to, video: p.video }).catch((err) => console.warn('[example] call failed', err));
      }
    };
    tryPending();
    const t = setInterval(tryPending, 500);
    return () => clearInterval(t);
  }, [client, state]);

  if (!loaded) return null;
  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      {session && client ? (
        <Home client={client} session={session} onSignOut={signOut} />
      ) : (
        <SignIn onSignIn={signIn} />
      )}
      {client ? <CallUI client={client} inCallManager={InCallManager} /> : null}
    </View>
  );
}

function SignIn({ onSignIn }: { onSignIn: (s: Session) => void }) {
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [identity, setIdentity] = useState('');
  const [name, setName] = useState('');
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
        <Text style={styles.h1}>SelfRTC</Text>
        <Text style={styles.muted}>React Native example: 1:1 and group video calls.</Text>
        <Field label="Server URL" value={server} onChangeText={setServer} testID="server" />
        <Field label="Your user id" value={identity} onChangeText={setIdentity} placeholder="alice" testID="identity" />
        <Field label="Display name" value={name} onChangeText={setName} placeholder="Alice" testID="name" />
        <Button
          testID="signin"
          title="Sign in"
          disabled={!identity.trim() || !server.trim()}
          onPress={() => onSignIn({ server: server.trim(), identity: identity.trim(), name: name.trim() || identity.trim() })}
        />
        <Text style={styles.hint}>
          Start the server with `npm run dev` (or `npm run dev:lan` for a phone). Tokens come from its dev endpoint here; in your
          app, your backend mints them.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Home({ client, session, onSignOut }: { client: SelfRTC; session: Session; onSignOut: () => void }) {
  const state = useSessionState(client);
  const [to, setTo] = useState('');
  const call = (video: boolean) => {
    const ids = to.split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length) void client.calls.invite({ to: ids, video }).catch((err) => console.warn('[example] call failed', err));
  };
  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
      <Text style={styles.h1}>Hi, {session.name}</Text>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: state === 'connected' ? '#22c55e' : '#f59e0b' }]} />
        <Text style={styles.muted} testID="session-state">
          {state === 'connected' ? `Online as ${session.identity}` : `${state}…`}
        </Text>
        {state !== 'connected' ? <ActivityIndicator color="#94a3b8" style={{ marginLeft: 8 }} /> : null}
      </View>
      <BackgroundRingingCard />
      <Field label="Call user id(s), comma-separated" value={to} onChangeText={setTo} placeholder="bob, carol" testID="callee" />
      <View style={styles.row}>
        <Button testID="video-call" title="Video call" onPress={() => call(true)} disabled={state !== 'connected'} flex />
        <View style={{ width: 12 }} />
        <Button testID="voice-call" title="Voice call" onPress={() => call(false)} disabled={state !== 'connected'} flex secondary />
      </View>
      <Text style={styles.hint}>Open the web demo at {session.server} in a browser and sign in as another user to call each other.</Text>
      <Button title="Sign out" onPress={onSignOut} secondary />
    </ScrollView>
  );
}

/** Android: offers to fix the settings that stop calls ringing after the app was swiped away. */
function BackgroundRingingCard() {
  const [optimized, setOptimized] = useState(false); // battery optimization still on
  const [oem, setOem] = useState(false); // manufacturer with its own autostart manager
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const refresh = async () => {
      setOptimized(!(await SelfRTCBackground.isIgnoringBatteryOptimizations()));
      setOem(await SelfRTCBackground.hasAggressiveBatteryManager());
    };
    void refresh();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void refresh()); // back from Settings
    return () => sub.remove();
  }, []);
  if (!optimized && !oem) return null;
  return (
    <View style={styles.card} testID="background-card">
      <Text style={styles.cardTitle}>Make sure calls ring</Text>
      <Text style={styles.muted}>Your phone may stop this app from receiving calls after you close it.</Text>
      {optimized ? (
        <Button testID="allow-background" title="Allow background" onPress={() => void SelfRTCBackground.requestIgnoreBatteryOptimizations()} />
      ) : null}
      {oem ? <Button title="Open autostart settings" onPress={() => void SelfRTCBackground.openAutostartSettings()} secondary /> : null}
    </View>
  );
}

function Field(props: { label: string; value: string; onChangeText: (s: string) => void; placeholder?: string; testID?: string }) {
  return (
    <View style={{ marginTop: 18 }}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        testID={props.testID}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor="#64748b"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
    </View>
  );
}

function Button(props: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean; flex?: boolean; testID?: string }) {
  return (
    <Pressable
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      style={({ pressed }) => [
        styles.button,
        props.secondary && styles.buttonSecondary,
        props.flex && styles.flex,
        (pressed || props.disabled) && { opacity: props.disabled ? 0.4 : 0.8 },
      ]}
    >
      <Text style={styles.buttonText}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0f17' },
  flex: { flex: 1 },
  form: { padding: 24, paddingTop: 80 },
  h1: { color: '#fff', fontSize: 32, fontWeight: '700' },
  muted: { color: '#94a3b8', fontSize: 15, marginTop: 6 },
  card: { backgroundColor: '#111827', borderRadius: 14, padding: 16, marginTop: 20 },
  cardTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },
  hint: { color: '#64748b', fontSize: 13, marginTop: 20, lineHeight: 19 },
  label: { color: '#cbd5e1', fontSize: 14, marginBottom: 6 },
  input: { backgroundColor: '#111827', borderColor: '#1f2937', borderWidth: 1, borderRadius: 12, color: '#fff', padding: 14, fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: 16 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8, marginTop: 6 },
  button: { backgroundColor: '#6366f1', borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 20 },
  buttonSecondary: { backgroundColor: '#1f2937' },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
});
