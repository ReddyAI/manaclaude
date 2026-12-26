package com.reddyai.passbook.smoothness

import android.app.Activity
import android.os.Build
import android.view.Display

/**
 * How many times a second the screen draws the app.
 *
 * From Android 15 on, a window that doesn't say what it wants gets what its
 * views ask for. A list asks for 120 while it glides fast, for 80 when it slows
 * down and for 60 in its last stretch, which is where the eye follows the text.
 * Some phones hold such a window at 60 or 90 altogether. A window that names a
 * rate gets it, so this one names the screen's highest. Battery saver and the
 * phone's own setting for the screen still win.
 */
internal object ScreenRate {
  fun askForTop(activity: Activity) {
    val top = topOf(screenOf(activity) ?: return) ?: return
    val window = activity.window ?: return
    val wanted = window.attributes
    if (wanted.preferredDisplayModeId == top.modeId && wanted.preferredRefreshRate == top.refreshRate) return
    wanted.preferredDisplayModeId = top.modeId
    wanted.preferredRefreshRate = top.refreshRate
    window.attributes = wanted
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      window.isFrameRatePowerSavingsBalanced = false
    }
  }

  /** Now and at most. */
  fun of(activity: Activity): Pair<Float, Float>? {
    val screen = screenOf(activity) ?: return null
    return Pair(screen.refreshRate, topOf(screen)?.refreshRate ?: screen.refreshRate)
  }

  private fun screenOf(activity: Activity): Display? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      activity.display
    } else {
      @Suppress("DEPRECATION")
      activity.windowManager.defaultDisplay
    }

  /** The fastest mode with as many pixels as there are now, so nothing changes size. */
  private fun topOf(screen: Display): Display.Mode? {
    val now = screen.mode ?: return null
    return screen.supportedModes
      .filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight }
      .maxByOrNull { it.refreshRate }
  }
}
