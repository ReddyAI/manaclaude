package com.reddyai.passbook.lock

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Notices a finger that was added to the phone. Android doesn't tell an app
 * which finger opened it, nor that there is a new one. But it makes a key
 * useless for good once a finger is added, if the key was made that way. So
 * there is one such key, which encrypts nothing and is only looked at.
 */
internal object Fingers {
  private const val STORE = "AndroidKeyStore"
  private const val NAME = "passbook.fingers"

  /** False when a finger was added since `trust`, when all were removed, and before the first `trust`. */
  fun same(): Boolean {
    val works = runCatching {
      val key = KeyStore.getInstance(STORE).apply { load(null) }.getKey(NAME, null) as SecretKey
      Cipher.getInstance("AES/GCM/NoPadding").init(Cipher.ENCRYPT_MODE, key)
    }
    return works.isSuccess
  }

  /** Takes the fingers as they are now. False where the phone can't make such a key. */
  fun trust(): Boolean {
    val made = runCatching { make() }
    return made.isSuccess
  }

  private fun make() {
    val spec = KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setUserAuthenticationRequired(true)
      .setInvalidatedByBiometricEnrollment(true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
    }
    KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
      init(spec.build())
      generateKey()
    }
  }
}
