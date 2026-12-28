package com.reddyai.passbook.exits

import android.content.Context
import java.io.File
import kotlin.math.abs

/**
 * Android says that the app crashed, but not where. So while it goes down, the class of
 * the error and its stack are written to a file. Not what the error says: that could
 * hold anything.
 */
internal object LastCrash {
  private const val FILE = "passbook-last-crash"
  /** How far Android's moment and ours can be apart, in milliseconds. */
  private const val NEAR = 10_000L

  private var watching = false

  @Synchronized
  fun watch(context: Context) {
    if (watching) return
    watching = true
    val file = fileIn(context)
    val before = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      runCatching { file.writeText(describe(error)) }
      before?.uncaughtException(thread, error)
    }
  }

  /** The class and the stack of the error at that moment, if it could be written down. */
  fun near(context: Context, moment: Long): Pair<String, String>? = runCatching {
    val file = fileIn(context)
    if (abs(file.lastModified() - moment) > NEAR) return null
    val text = file.readText()
    text.substringBefore('\n') to text.substringAfter('\n', "")
  }.getOrNull()

  private fun fileIn(context: Context) = File(context.noBackupFilesDir, FILE)

  /** The one at the bottom is the one that started it. */
  private fun describe(error: Throwable): String {
    val first = generateSequence(error) { it.cause }.take(10).last()
    return (listOf(first.javaClass.name) + first.stackTrace.take(MOST_LINES).map { "at $it" })
      .joinToString("\n")
  }
}
