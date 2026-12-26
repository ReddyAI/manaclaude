package com.reddyai.passbook.lock

import android.app.Application
import android.content.Context
import expo.modules.core.BasePackage
import expo.modules.core.interfaces.ApplicationLifecycleListener

class LockPackage : BasePackage() {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) = application.registerActivityLifecycleCallbacks(Away)
    })
}
