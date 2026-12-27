package com.reddyai.passbook.lock

import android.app.Activity
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.view.inspector.WindowInspector

/** What the app does around a gift card's PIN or a recovery code while it shows or was copied. */
internal object Secrets {
  /** ClipDescription.EXTRA_IS_SENSITIVE, which has a name only since Android 13. */
  private const val SENSITIVE = "android.content.extra.IS_SENSITIVE"
  private val later = Handler(Looper.getMainLooper())

  /** No screenshots and no recording, on every window there is: a sheet has one of its own. */
  fun hideFromPictures(activity: Activity?, on: Boolean) {
    val window = activity?.window ?: return
    window.setFlags(if (on) FLAG_SECURE else 0, FLAG_SECURE)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
    WindowInspector.getGlobalWindowViews().forEach { if (it !== window.decorView) mark(it, on) }
  }

  private fun mark(view: View, on: Boolean) {
    val params = view.layoutParams as? WindowManager.LayoutParams ?: return
    params.flags = if (on) params.flags or FLAG_SECURE else params.flags and FLAG_SECURE.inv()
    // Gone meanwhile, when a sheet is just closing.
    runCatching { activityWindows(view.context)?.updateViewLayout(view, params) }
  }

  private fun activityWindows(context: Context) =
    context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager

  /**
   * Empties the clipboard after `ms`. By then the app is often out of sight,
   * where some phones stop it altogether, so Android's own alarm does it too.
   */
  fun clearClipboard(context: Context, ms: Long) {
    val app = context.applicationContext
    later.removeCallbacksAndMessages(null)
    later.postDelayed({ clear(app) }, ms)
    val alarms = app.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
    alarms?.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, alarm(app))
  }

  private fun alarm(context: Context) = PendingIntent.getBroadcast(
    context,
    0,
    Intent(context, ClipboardAlarm::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  fun clear(context: Context) {
    later.removeCallbacksAndMessages(null)
    (context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager)?.cancel(alarm(context))
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    // Something else was copied since. Out of sight Android doesn't tell, and then it goes too.
    val about = clipboard.primaryClipDescription
    if (about != null && about.extras?.getBoolean(SENSITIVE) != true) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) clipboard.clearPrimaryClip()
    else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
  }
}

class ClipboardAlarm : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) = Secrets.clear(context.applicationContext)
}
