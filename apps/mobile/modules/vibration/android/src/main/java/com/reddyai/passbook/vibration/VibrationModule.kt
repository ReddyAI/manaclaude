package com.reddyai.passbook.vibration

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.annotation.RequiresApi
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

/**
 * Plays the vibrations that src/design/vibrations.ts describes. They count as
 * touch feedback, so the phone's own strength for that (or its off) applies on top.
 */
class VibrationModule : Module() {
  private val motor: Vibrator? by lazy {
    val context = appContext.reactContext
    val found = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context?.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      context?.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }
    found?.takeIf { it.hasVibrator() }
  }

  /** Asking for a vibration waits for Android's answer, so the app's own thread doesn't do it. */
  private val line = Executors.newSingleThreadExecutor()

  override fun definition() = ModuleDefinition {
    Name("PassbookVibration")

    // What the motor can do: the phone maker's clicks, single strokes with a strength, or pulses with one.
    Function("abilities") {
      val motor = motor
      mapOf(
        "clicks" to (motor != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && knowsClicks(motor)),
        "strokes" to (motor != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && knowsStrokes(motor)),
        "pulses" to (motor != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && motor.hasAmplitudeControl())
      )
    }

    Function("click") { id: Int ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) play { VibrationEffect.createPredefined(id) }
    }

    // Each with its strength from 0 to 1 and the pause before it in milliseconds.
    Function("strokes") { ids: List<Int>, strengths: List<Double>, pauses: List<Int> ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        play {
          val whole = VibrationEffect.startComposition()
          ids.forEachIndexed { i, id -> whole.addPrimitive(id, strengths[i].toFloat(), pauses[i]) }
          whole.compose()
        }
      }
    }

    // Milliseconds, each with its strength from 0 to 255. 0 is a pause.
    Function("pulses") { times: List<Int>, strengths: List<Int> ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        play {
          VibrationEffect.createWaveform(times.map { it.toLong() }.toLongArray(), strengths.toIntArray(), -1)
        }
      }
    }

    OnDestroy { line.shutdown() }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun knowsClicks(motor: Vibrator) = motor.areAllEffectsSupported(
    VibrationEffect.EFFECT_TICK,
    VibrationEffect.EFFECT_CLICK,
    VibrationEffect.EFFECT_HEAVY_CLICK,
    VibrationEffect.EFFECT_DOUBLE_CLICK
  ) != Vibrator.VIBRATION_EFFECT_SUPPORT_NO

  @RequiresApi(Build.VERSION_CODES.S)
  private fun knowsStrokes(motor: Vibrator) = motor.areAllPrimitivesSupported(
    VibrationEffect.Composition.PRIMITIVE_CLICK,
    VibrationEffect.Composition.PRIMITIVE_TICK,
    VibrationEffect.Composition.PRIMITIVE_THUD
  )

  @RequiresApi(Build.VERSION_CODES.O)
  private fun play(make: () -> VibrationEffect) {
    val motor = motor ?: return
    line.execute {
      // A vibration is a nicety: whatever a phone has against it, the app goes on.
      runCatching {
        val effect = make()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          motor.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
        } else {
          val touch = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
          @Suppress("DEPRECATION")
          motor.vibrate(effect, touch)
        }
      }
    }
  }
}
