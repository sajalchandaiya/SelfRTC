package dev.selfrtc.reactnative;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

/**
 * Foreground service of type "microphone" (+ "camera" for video) that runs while a call is in
 * progress. Without it Android stops giving a backgrounded app microphone and camera input, so the
 * other side hears silence and sees a frozen picture as soon as the user leaves the app or locks
 * the phone. Shows an ongoing "call in progress" notification that reopens the app.
 */
public class CallService extends Service {
  private static final String TAG = "SelfRTCCallService";
  private static final String CHANNEL_ID = "selfrtc_call";
  private static final int NOTIFICATION_ID = 7422;

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    String title = intent != null && intent.getStringExtra("title") != null ? intent.getStringExtra("title") : "Call in progress";
    String text = intent != null && intent.getStringExtra("text") != null ? intent.getStringExtra("text") : "Tap to return to the call";
    boolean video = intent != null && intent.getBooleanExtra("video", false);

    NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
    Notification.Builder builder;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, "Calls", NotificationManager.IMPORTANCE_LOW));
      builder = new Notification.Builder(this, CHANNEL_ID);
    } else {
      builder = new Notification.Builder(this);
    }
    Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
    if (launch != null) {
      launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
      builder.setContentIntent(PendingIntent.getActivity(this, 1, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }
    Notification notification = builder
        .setContentTitle(title)
        .setContentText(text)
        .setSmallIcon(getApplicationInfo().icon)
        .setOngoing(true)
        .build();
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        int type = 0;
        if (granted(Manifest.permission.RECORD_AUDIO)) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        if (video && granted(Manifest.permission.CAMERA)) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        if (type == 0) {
          stopSelf();
          return START_NOT_STICKY;
        }
        startForeground(NOTIFICATION_ID, notification, type);
      } else {
        startForeground(NOTIFICATION_ID, notification);
      }
    } catch (Exception e) {
      // e.g. started while the app was already in the background (Android 12+ / 14 rules).
      Log.w(TAG, "could not start the call foreground service", e);
      stopSelf();
    }
    return START_NOT_STICKY;
  }

  private boolean granted(String permission) {
    return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
  }

  @Override
  public void onTaskRemoved(Intent rootIntent) {
    stopSelf();
    super.onTaskRemoved(rootIntent);
  }

  @Override
  public void onDestroy() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
    super.onDestroy();
  }
}
