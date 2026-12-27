package com.reddyai.passbook.smoothness

import android.app.Activity
import android.os.SystemClock

/** Knows whether something in the app's window is scrolling, by finger or gliding on after it. */
internal object Scrolling {
  @Volatile
  private var last = 0L

  /** What the app calls the page that is open. */
  @Volatile
  var page = ""

  fun watch(activity: Activity) {
    activity.window?.decorView?.viewTreeObserver?.addOnScrollChangedListener {
      last = SystemClock.uptimeMillis()
    }
  }

  /** Milliseconds since something last moved. */
  fun stillFor(): Long = SystemClock.uptimeMillis() - last
}
