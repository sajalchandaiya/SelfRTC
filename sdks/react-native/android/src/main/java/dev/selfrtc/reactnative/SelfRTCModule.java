package dev.selfrtc.reactnative;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import com.facebook.react.bridge.Promise;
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

  /** Starts the call foreground service (keeps mic / camera input in the background). */
  @ReactMethod
  public void startCallService(boolean video, Promise promise) {
    Intent intent = new Intent(getReactApplicationContext(), CallService.class).putExtra("video", video);
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getReactApplicationContext().startForegroundService(intent);
      else getReactApplicationContext().startService(intent);
      promise.resolve(true);
    } catch (Exception e) {
      promise.reject("service_failed", e.getMessage(), e);
    }
  }

  @ReactMethod
  public void isIgnoringBatteryOptimizations(Promise promise) {
    promise.resolve(BatteryHelper.isIgnoringBatteryOptimizations(getReactApplicationContext()));
  }

  @ReactMethod
  public void requestIgnoreBatteryOptimizations(Promise promise) {
    promise.resolve(BatteryHelper.requestIgnoreBatteryOptimizations(getReactApplicationContext()));
  }

  @ReactMethod
  public void openAutostartSettings(Promise promise) {
    promise.resolve(BatteryHelper.openAutostartSettings(getReactApplicationContext()));
  }

  @ReactMethod
  public void hasAggressiveBatteryManager(Promise promise) {
    promise.resolve(BatteryHelper.hasAggressiveBatteryManager());
  }

  @ReactMethod
  public void stopCallService() {
    getReactApplicationContext().stopService(new Intent(getReactApplicationContext(), CallService.class));
  }
}
