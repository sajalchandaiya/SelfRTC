package dev.selfrtc.flutter

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/** Native helpers for selfrtc_flutter (currently: the screen-share foreground service). */
class SelfRTCPlugin : FlutterPlugin, MethodChannel.MethodCallHandler {
    private lateinit var channel: MethodChannel
    private lateinit var context: Context

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        context = binding.applicationContext
        channel = MethodChannel(binding.binaryMessenger, "dev.selfrtc.flutter/native")
        channel.setMethodCallHandler(this)
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel.setMethodCallHandler(null)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "startScreenShareService" -> {
                val intent = Intent(context, ScreenShareService::class.java)
                    .putExtra("title", call.argument<String>("title") ?: "Sharing your screen")
                    .putExtra("text", call.argument<String>("text") ?: "Tap to return to the call")
                // Reply once the service is in the foreground (onStartCommand runs later on this thread).
                var replied = false
                val reply = { ok: Boolean ->
                    if (!replied) {
                        replied = true
                        result.success(ok)
                    }
                }
                ScreenShareService.onStarted = { reply(true) }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
                    else context.startService(intent)
                    Handler(Looper.getMainLooper()).postDelayed({ reply(false) }, 5000)
                } catch (e: Exception) {
                    ScreenShareService.onStarted = null
                    replied = true
                    result.error("service_failed", e.message, null)
                }
            }
            "stopScreenShareService" -> {
                context.stopService(Intent(context, ScreenShareService::class.java))
                result.success(true)
            }
            else -> result.notImplemented()
        }
    }
}
