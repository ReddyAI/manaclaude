package com.reddyai.passbook.signinreturn

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/**
 * Waits at 127.0.0.1 for a browser on this device to come back from a sign-in
 * page. Each visit to [path] gets [page], and its address goes to [onReturn].
 * Any app on the device can visit, so whoever gets the address has to check
 * that it belongs to the sign-in they started.
 *
 * Nothing in here is Android's own, so it can be tried on any computer.
 */
class ReturnListener(
  private val path: String,
  private val page: String,
  private val onReturn: (address: String) -> Unit
) {
  private var open: ServerSocket? = null

  /** Starts waiting at [wanted], or at any free port when another app has that one. Gives the port. */
  @Synchronized
  fun start(wanted: Int): Int {
    stop()
    val here = InetAddress.getByName("127.0.0.1")
    val socket = try {
      ServerSocket(wanted, 8, here)
    } catch (_: IOException) {
      ServerSocket(0, 8, here)
    }
    open = socket
    thread(name = "sign-in-return", isDaemon = true) {
      while (true) {
        val visitor = try {
          socket.accept()
        } catch (_: IOException) {
          break
        }
        // Browsers open connections ahead of time and leave them silent, so none waits for another.
        thread(name = "sign-in-visit", isDaemon = true) {
          visitor.use { serve(it, socket.localPort) }
        }
      }
    }
    return socket.localPort
  }

  @Synchronized
  fun stop() {
    try {
      open?.close()
    } catch (_: IOException) {
      // It is closed either way.
    }
    open = null
  }

  private fun serve(visitor: Socket, port: Int) {
    try {
      visitor.soTimeout = 10_000
      // "GET /auth/callback?code=... HTTP/1.1"
      val asked = head(visitor.getInputStream())?.substringBefore("\r\n")?.split(' ') ?: return
      val target = asked.getOrElse(1) { "" }
      val found = asked[0] == "GET" && target.substringBefore('?') == path
      if (found) onReturn("http://127.0.0.1:$port$target")
      val body = (if (found) page else "Nothing here.").toByteArray()
      val answer = listOf(
        "HTTP/1.1 " + if (found) "200 OK" else "404 Not Found",
        "Content-Type: text/html; charset=utf-8",
        "Content-Length: ${body.size}",
        // The address holds a code that works once. It is nobody else's business.
        "Cache-Control: no-store",
        "Referrer-Policy: no-referrer",
        "Connection: close"
      ).joinToString("\r\n", postfix = "\r\n\r\n")
      visitor.getOutputStream().apply {
        write(answer.toByteArray())
        write(body)
        flush()
      }
      visitor.shutdownOutput()
    } catch (_: IOException) {
      // The browser hung up. If it had asked, the address is on its way already.
    }
  }

  /**
   * A request up to its blank line, or null when it ends early or is too long
   * to be a sign-in's. It is read whole: closing a connection with something
   * left unread can take the answer down with it.
   */
  private fun head(input: InputStream): String? {
    val from = input.buffered()
    val read = ByteArrayOutputStream()
    var lineIsEmpty = false
    while (read.size() < 65_536) {
      val next = from.read()
      if (next < 0) return null
      read.write(next)
      if (next == '\n'.code) {
        if (lineIsEmpty) return read.toString("UTF-8")
        lineIsEmpty = true
      } else if (next != '\r'.code) {
        lineIsEmpty = false
      }
    }
    return null
  }
}
