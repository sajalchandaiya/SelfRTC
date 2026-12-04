package dev.selfrtc.reactnative;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import java.util.Locale;

/**
 * Background-delivery helpers. Battery optimization (all Android) and the "autostart" / background
 * app managers of some manufacturers (Xiaomi, Oppo, Vivo, Huawei, Samsung, …) can stop a
 * swiped-away app from being woken by pushes, so incoming calls never ring.
 */
final class BatteryHelper {
  private BatteryHelper() {}

  static boolean isIgnoringBatteryOptimizations(Context context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
    PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
    return pm.isIgnoringBatteryOptimizations(context.getPackageName());
  }

  static boolean requestIgnoreBatteryOptimizations(Context context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
    Intent direct = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.getPackageName()));
    if (start(context, direct)) return true;
    return start(context, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
  }

  private static final String[][] AUTOSTART = {
    {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"}, // Xiaomi / Redmi / POCO
    {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"}, // Oppo / Realme
    {"com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"},
    {"com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"},
    {"com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
    {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"}, // Vivo / iQOO
    {"com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"},
    {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"}, // Huawei / Honor
    {"com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"},
    {"com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
    {"com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"}, // Samsung
    {"com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"}, // Asus
    {"com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity"},
    {"com.transsion.phonemanager", "com.itel.autobootmanager.activity.AutoBootMgrActivity"}, // Tecno / Infinix / itel
  };

  static boolean openAutostartSettings(Context context) {
    for (String[] c : AUTOSTART) {
      if (start(context, new Intent().setComponent(new ComponentName(c[0], c[1])))) return true;
    }
    return start(context, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.getPackageName())));
  }

  static boolean hasAggressiveBatteryManager() {
    String m = Build.MANUFACTURER.toLowerCase(Locale.ROOT);
    for (String b : new String[] {"xiaomi", "redmi", "poco", "oppo", "realme", "oneplus", "vivo", "iqoo", "huawei", "honor",
        "samsung", "asus", "letv", "meizu", "tecno", "infinix", "itel"}) {
      if (m.contains(b)) return true;
    }
    return false;
  }

  private static boolean start(Context context, Intent intent) {
    try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      return true;
    } catch (Exception e) {
      return false;
    }
  }
}
