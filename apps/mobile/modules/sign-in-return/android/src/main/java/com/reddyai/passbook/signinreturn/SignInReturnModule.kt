package com.reddyai.passbook.signinreturn

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The app's side of [ReturnListener]. See src/features/settings/ai/planSignIn.ts. */
class SignInReturnModule : Module() {
  private var listener: ReturnListener? = null

  override fun definition() = ModuleDefinition {
    Name("SignInReturn")

    Events("onReturn")

    AsyncFunction("start") { port: Int, path: String, page: String ->
      finish()
      val next = ReturnListener(path, page) { address ->
        sendEvent("onReturn", mapOf("address" to address))
      }
      val got = next.start(port)
      listener = next
      appContext.reactContext?.let { SignInWaitService.start(it) }
      got
    }

    AsyncFunction("stop") {
      finish()
    }

    OnDestroy {
      finish()
    }
  }

  private fun finish() {
    val waiting = listener ?: return
    listener = null
    waiting.stop()
    appContext.reactContext?.let { SignInWaitService.stop(it) }
  }
}
