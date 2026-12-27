package com.reddyai.passbook.smoothness

import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.view.FrameMetrics
import android.view.Window
import androidx.annotation.RequiresApi

/**
 * Writes down the frames that are drawn while something moves, from what
 * Android measures itself. src/design/frames.ts counts the refreshes that had
 * none. It only runs while it is switched on (Settings, Status).
 */
@RequiresApi(Build.VERSION_CODES.S)
internal class FrameCounter(private val window: Window) : Window.OnFrameMetricsAvailableListener {
  private val thread = HandlerThread("frame-counter").apply { start() }
  private val frames = ArrayList<List<Any>>()
  private var written = 0

  /** Both on the main thread. */
  fun start() = window.addOnFrameMetricsAvailableListener(this, Handler(thread.looper))

  fun stop() {
    window.removeOnFrameMetricsAvailableListener(this)
    thread.quitSafely()
  }

  @Synchronized
  override fun onFrameMetricsAvailable(from: Window, frame: FrameMetrics, missed: Int) {
    // This comes a few frames after the frame itself.
    if (Scrolling.stillFor() > 100 || written == MOST) return
    written += 1
    fun ms(what: Int) = frame.getMetric(what) / 1e6
    frames.add(
      listOf(
        ms(FrameMetrics.INTENDED_VSYNC_TIMESTAMP),
        ms(FrameMetrics.TOTAL_DURATION),
        ms(FrameMetrics.DEADLINE),
        Scrolling.page
      )
    )
  }

  /** Those since the last time: when it was due, what it took, what it had, and the page. */
  @Synchronized
  fun take(): List<List<Any>> = ArrayList(frames).also { frames.clear() }

  private companion object {
    /** About five minutes of scrolling, in case nobody switches it off. */
    const val MOST = 36_000
  }
}
