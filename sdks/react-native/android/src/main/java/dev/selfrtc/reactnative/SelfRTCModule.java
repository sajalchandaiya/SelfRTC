package dev.selfrtc.reactnative;

import android.content.pm.PackageManager;
import android.os.Build;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

public class SelfRTCModule extends ReactContextBaseJavaModule {
  public SelfRTCModule(ReactApplicationContext context) {
    super(context);
  }

  @Override
  public String getName() {
    return "SelfRTCNative";
  }

  /**
   * Whether the system call screen (Telecom / ConnectionService) exists. Telecom is optional on
   * Android 13+ (tablets, Chromebooks, some emulators); using it there throws an exception that
   * tears down React Native, so SelfRTC checks first.
   */
  @ReactMethod(isBlockingSynchronousMethod = true)
  public boolean hasTelecom() {
    if (Build.VERSION.SDK_INT < 33) return true;
    PackageManager pm = getReactApplicationContext().getPackageManager();
    return pm.hasSystemFeature("android.software.telecom");
  }
}
