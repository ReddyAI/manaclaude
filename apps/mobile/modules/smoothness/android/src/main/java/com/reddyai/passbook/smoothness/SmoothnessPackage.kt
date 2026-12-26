package com.reddyai.passbook.smoothness

import android.app.Activity
import android.content.Context
import android.os.Bundle
import expo.modules.core.BasePackage
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Runs when the app's window opens, before any of our JavaScript does. */
class SmoothnessPackage : BasePackage() {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> = listOf(object : ReactActivityLifecycleListener {
    override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
      ask(activity)
      Scrolling.watch(activity)
    }

    // The screen's modes can change while the app is away.
    override fun onResume(activity: Activity) = ask(activity)
  })

  /** A phone that answers oddly gets the rate it would have had. The app still opens. */
  private fun ask(activity: Activity) {
    runCatching { ScreenRate.askForTop(activity) }
  }
}
