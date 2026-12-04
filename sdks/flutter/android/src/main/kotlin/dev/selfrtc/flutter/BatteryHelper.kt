package dev.selfrtc.flutter

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

/**
 * Background-delivery helpers. Battery optimization (all Android) and the "autostart" / background
 * app managers of some manufacturers (Xiaomi, Oppo, Vivo, Huawei, Samsung, …) can stop a
 * swiped-away app from being woken by pushes, so incoming calls never ring.
 */
object BatteryHelper {
    fun isIgnoringBatteryOptimizations(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    /** Shows the system "Let app always run in background?" dialog (falls back to the settings list). */
    fun requestIgnoreBatteryOptimizations(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
        if (start(context, direct)) return true
        return start(context, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
    }

    /** Manufacturer screens where background start / autostart is allowed per app. */
    private val autostartComponents = listOf(
        "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity", // Xiaomi / Redmi / POCO
        "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity", // Oppo / Realme
        "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
        "com.oplus.safecenter" to "com.oplus.safecenter.permission.startup.StartupAppListActivity",
        "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
        "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity", // Vivo / iQOO
        "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager",
        "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity", // Huawei / Honor
        "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity",
        "com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
        "com.samsung.android.lool" to "com.samsung.android.sm.battery.ui.BatteryActivity", // Samsung
        "com.asus.mobilemanager" to "com.asus.mobilemanager.autostart.AutoStartActivity", // Asus
        "com.letv.android.letvsafe" to "com.letv.android.letvsafe.AutobootManageActivity",
        "com.transsion.phonemanager" to "com.itel.autobootmanager.activity.AutoBootMgrActivity", // Tecno / Infinix / itel
    )

    /** Opens this manufacturer's autostart screen, else the app's system settings page. */
    fun openAutostartSettings(context: Context): Boolean {
        for ((pkg, cls) in autostartComponents) {
            if (start(context, Intent().setComponent(ComponentName(pkg, cls)))) return true
        }
        return start(context, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
    }

    /** Whether this phone's manufacturer is known to restrict background apps beyond stock Android. */
    fun hasAggressiveBatteryManager(): Boolean {
        val m = Build.MANUFACTURER.lowercase()
        return listOf("xiaomi", "redmi", "poco", "oppo", "realme", "oneplus", "vivo", "iqoo", "huawei", "honor",
            "samsung", "asus", "letv", "meizu", "tecno", "infinix", "itel").any { m.contains(it) }
    }

    private fun start(context: Context, intent: Intent): Boolean = try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (e: Exception) {
        false
    }
}
