package com.reddyai.passbook.smoothness

import android.os.Build
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The app's side of it. See src/design/scrolling.ts. */
class SmoothnessModule : Module() {
  private var counter: FrameCounter? = null

  override fun definition() = ModuleDefinition {
    Name("Smoothness")

    Function("stillFor") { Scrolling.stillFor().toDouble() }

    Function("screenRate") {
      appContext.currentActivity?.let { ScreenRate.of(it) }?.let { (now, top) ->
        mapOf("now" to now, "top" to top)
      }
    }

    AsyncFunction("startCounting") {
      stop()
      val activity = appContext.currentActivity
      if (activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        false
      } else {
        counter = FrameCounter(activity.window).also { it.start() }
        true
      }
    }.runOnQueue(Queues.MAIN)

    Function("takeFrames") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) null else counter?.take()
    }

    Function("onPage") { name: String -> Scrolling.page = name }

    AsyncFunction("stopCounting") { stop() }.runOnQueue(Queues.MAIN)

    OnDestroy { stop() }
  }

  private fun stop() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    counter?.stop()
    counter = null
  }
}
