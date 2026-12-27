package com.reddyai.passbook.lock

import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.util.Log
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** What the lock needs from Android besides the fingerprint. See src/features/lock/phone.ts. */
class LockModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PassbookLock")

    // Milliseconds out of sight before the app came back last.
    Function("awayFor") { Away.take().toDouble() }

    // Milliseconds since the phone was started.
    Function("upFor") { SystemClock.elapsedRealtime().toDouble() }

    // From how long an absence on the app comes back covered, and in which colour. Below 0: never.
    AsyncFunction("guard") { limit: Double, color: String ->
      val activity = appContext.currentActivity
      Away.guard(activity, if (limit < 0) null else limit.toLong(), Color.parseColor(color))
      // The list of recent apps then shows an empty page. Screenshots still work.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        activity?.setRecentsScreenshotEnabled(limit < 0)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("uncover") { Away.uncover() }.runOnQueue(Queues.MAIN)

    Function("newSalt") { hex(ByteArray(16).also { SecureRandom().nextBytes(it) }) }

    // What is kept in place of a PIN. Slow on purpose, so trying them all takes long.
    AsyncFunction("scramble") { pin: String, salt: String, rounds: Int ->
      val way = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) "PBKDF2WithHmacSHA256" else "PBKDF2WithHmacSHA1"
      val spec = PBEKeySpec(pin.toCharArray(), salt.toByteArray(), rounds, 256)
      val before = SystemClock.elapsedRealtime()
      val scrambled = hex(SecretKeyFactory.getInstance(way).generateSecret(spec).encoded)
      // For e2e/android/lock.mjs, which says how long the lock takes. Nothing of the PIN is in it.
      Log.i("PassbookLock", "$rounds rounds took ${SystemClock.elapsedRealtime() - before} ms")
      scrambled
    }

    AsyncFunction("sameFingers") { Fingers.same() }
    AsyncFunction("trustFingers") { Fingers.trust() }

    AsyncFunction("hideFromPictures") { on: Boolean ->
      Secrets.hideFromPictures(appContext.currentActivity, on)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("clearClipboard") { after: Double ->
      appContext.reactContext?.let { Secrets.clearClipboard(it, after.toLong()) }
    }.runOnQueue(Queues.MAIN)
  }

  private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
}
