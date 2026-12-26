package com.reddyai.passbook.signinreturn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

private const val CHANNEL = "sign-in"
private const val NOTIFICATION = 1455

/**
 * Keeps the app awake while a sign-in page is in front. Phones freeze an app
 * soon after it leaves the screen, and a frozen one can't answer the browser.
 * Android allows this for three minutes. After that the browser waits until
 * Passbook is opened again, which works too.
 */
class SignInWaitService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
      } else {
        startForeground(NOTIFICATION, notification())
      }
    } catch (_: RuntimeException) {
      // Not allowed right now. The sign-in goes on without it.
      stopSelf()
    }
    return START_NOT_STICKY
  }

  /** The three minutes are over. A service that stays on past this is an error to Android. */
  override fun onTimeout(startId: Int) {
    stopSelf()
  }

  /** The same, as Android 15 and later may say it. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  private fun notification(): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, "Signing in", NotificationManager.IMPORTANCE_LOW)
      )
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val back = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    return builder
      .setSmallIcon(android.R.drawable.ic_lock_idle_lock)
      .setContentTitle("Waiting for your sign-in")
      .setContentText("Finish it in the browser, or tap to go back to Passbook.")
      .setContentIntent(back)
      .build()
  }

  companion object {
    fun start(context: Context) {
      try {
        context.startService(Intent(context, SignInWaitService::class.java))
      } catch (_: RuntimeException) {
        // The app just left the screen. The sign-in goes on without it.
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, SignInWaitService::class.java))
    }
  }
}
