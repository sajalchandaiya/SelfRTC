/**
 * @format
 */
import { AppRegistry, Platform } from 'react-native';
import RNCallKeep from 'react-native-callkeep';
import { registerBackgroundCallHandler } from '@selfrtc/react-native';
import App from './App';
import { name as appName } from './app.json';

// Android: ring incoming calls while the app is in the background or killed (FCM data messages).
// Must run before registerComponent so it also runs in Firebase's headless task.
if (Platform.OS === 'android') {
  try {
    const messaging = require('@react-native-firebase/messaging');
    registerBackgroundCallHandler({ messaging, callKeep: RNCallKeep, appName: 'SelfRTC Example' });
  } catch (err) {
    console.warn('[example] Firebase not configured; background ringing disabled', err);
  }
}

AppRegistry.registerComponent(appName, () => App);
