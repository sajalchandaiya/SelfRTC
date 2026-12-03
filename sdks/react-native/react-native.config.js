// iOS: SelfRTCReactNative.podspec (PushKit → CallKit glue).
// Android: dev.selfrtc.reactnative.SelfRTCPackage (device capability checks).
module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: 'import dev.selfrtc.reactnative.SelfRTCPackage;',
        packageInstance: 'new SelfRTCPackage()',
      },
    },
  },
};
