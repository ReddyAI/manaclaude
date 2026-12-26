package com.reddyai.passbook.lock

import android.app.Activity
import android.app.Application
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.inspector.WindowInspector
import java.lang.ref.WeakReference

/**
 * Knows how long Passbook was out of sight. After a long enough absence it
 * covers the app before its first frame, so nothing shows until the lock
 * screen is up. A question from Android over the app, such as the one for the
 * microphone, is no absence. The clock runs on while the phone sleeps, and
 * setting the phone's time doesn't change it.
 */
internal object Away : Application.ActivityLifecycleCallbacks {
  private var inSight = 0
  private var left = 0L
  private var gone = 0L
  private var limit: Long? = null
  private var color = 0
  private var app = WeakReference<Activity>(null)
  private val covered = mutableListOf<View>()

  /** How long it was away last, once: 0 until the next time. */
  @Synchronized
  fun take(): Long = gone.also { gone = 0 }

  /** Absences of `limit` ms and more cover `activity`; null covers nothing. */
  fun guard(activity: Activity?, limit: Long?, color: Int) {
    app = WeakReference(activity)
    this.limit = limit
    this.color = color
  }

  fun uncover() {
    covered.forEach { it.foreground = null }
    covered.clear()
  }

  @Synchronized
  override fun onActivityStarted(activity: Activity) {
    if (inSight == 0 && left > 0) {
      gone = SystemClock.elapsedRealtime() - left
      val most = limit
      if (most != null && gone >= most && activity === app.get()) cover(activity)
    }
    inSight += 1
  }

  @Synchronized
  override fun onActivityStopped(activity: Activity) {
    inSight -= 1
    if (inSight == 0) left = SystemClock.elapsedRealtime()
  }

  /** Every window there is: a sheet has one of its own. */
  private fun cover(activity: Activity) {
    uncover()
    covered += if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      WindowInspector.getGlobalWindowViews()
    } else {
      listOf(activity.window.decorView)
    }
    covered.forEach { it.foreground = ColorDrawable(color) }
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
  override fun onActivityResumed(activity: Activity) = Unit
  override fun onActivityPaused(activity: Activity) = Unit
  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
  override fun onActivityDestroyed(activity: Activity) = Unit
}
