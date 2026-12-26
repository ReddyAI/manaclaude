package com.reddyai.passbook.smoothness

import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.view.FrameMetrics
import android.view.Window
import androidx.annotation.RequiresApi
import kotlin.math.max

/**
 * Counts the frames that are drawn while something scrolls, from what Android
 * measures itself. It only runs while it is switched on (Settings, Status).
 */
@RequiresApi(Build.VERSION_CODES.S)
internal class FrameCounter(private val window: Window, topRate: Float) :
  Window.OnFrameMetricsAvailableListener {
  private val thread = HandlerThread("frame-counter").apply { start() }

  /** Two frames further apart than this belong to a pause, unless the second one was late. */
  private val pause = (2.5 * 1e9 / topRate).toLong()

  private var before = 0L
  private var frames = 0
  private var late = 0
  private var time = 0L
  private var slowest = 0L

  /** Both on the main thread. */
  fun start() = window.addOnFrameMetricsAvailableListener(this, Handler(thread.looper))

  fun stop() {
    window.removeOnFrameMetricsAvailableListener(this)
    thread.quitSafely()
  }

  @Synchronized
  override fun onFrameMetricsAvailable(from: Window, frame: FrameMetrics, missed: Int) {
    val at = frame.getMetric(FrameMetrics.VSYNC_TIMESTAMP)
    val took = frame.getMetric(FrameMetrics.TOTAL_DURATION)
    val since = at - before
    before = at
    // This comes a few frames after the frame itself.
    if (Scrolling.stillFor() > 100) return
    val wasLate = took > frame.getMetric(FrameMetrics.DEADLINE)
    if (since !in 1..(if (wasLate) 1_000_000_000L else pause)) return
    frames += 1
    time += since
    slowest = max(slowest, took)
    if (wasLate) late += 1
  }

  @Synchronized
  fun soFar(): Map<String, Any> = mapOf(
    "frames" to frames,
    "seconds" to time / 1e9,
    "late" to late,
    "slowestMs" to slowest / 1e6
  )
}
