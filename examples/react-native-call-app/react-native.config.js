// Firebase is only used on Android here: iOS rings through PushKit (VoIP push) + CallKit,
// so the Firebase iOS pods are left out.
module.exports = {
  dependencies: {
    '@react-native-firebase/app': { platforms: { ios: null } },
    '@react-native-firebase/messaging': { platforms: { ios: null } },
  },
};
