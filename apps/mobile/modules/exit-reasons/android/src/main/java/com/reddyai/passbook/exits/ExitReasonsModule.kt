package com.reddyai.passbook.exits

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Why the app ended the last times. See src/features/problems/exits.ts. */
class ExitReasonsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PassbookExitReasons")

    OnCreate { appContext.reactContext?.let(LastCrash::watch) }

    AsyncFunction("since") { after: Double ->
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) emptyList()
      else read(context, after.toLong())
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun read(context: Context, after: Long): List<Map<String, Any?>> {
    val manager = context.getSystemService(ActivityManager::class.java) ?: return emptyList()
    return manager.getHistoricalProcessExitReasons(null, 0, 10)
      .filter { it.timestamp > after && it.processName == context.packageName }
      .mapNotNull { exit ->
        val kind = when (exit.reason) {
          ApplicationExitInfo.REASON_CRASH -> "crash"
          ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash"
          ApplicationExitInfo.REASON_ANR -> "not_answering"
          else -> return@mapNotNull null
        }
        val written = if (kind == "crash") LastCrash.near(context, exit.timestamp) else null
        mapOf(
          "at" to exit.timestamp.toDouble(),
          "kind" to kind,
          "name" to written?.first,
          "place" to (written?.second ?: if (kind == "not_answering") mainThread(exit) else "")
        )
      }
  }

  /** The lines of Android's trace that say what the main thread was at. */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun mainThread(exit: ApplicationExitInfo): String = runCatching {
    exit.traceInputStream?.bufferedReader()?.useLines { lines ->
      lines.dropWhile { !it.startsWith("\"main\"") }
        .drop(1)
        .takeWhile { it.isNotBlank() }
        .filter { it.trimStart().startsWith("at ") }
        .take(MOST_LINES)
        .joinToString("\n")
    }
  }.getOrNull().orEmpty()
}

internal const val MOST_LINES = 30
