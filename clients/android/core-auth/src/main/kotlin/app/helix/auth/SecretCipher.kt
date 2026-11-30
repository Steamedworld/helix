package app.helix.auth

import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encrypts persisted credentials. On Android the implementation is backed by an Android Keystore key that
 * never leaves the secure hardware/TEE (non-exportable AES-256-GCM); on the JVM (tests, desktop tooling)
 * [AesGcmCipher] takes any [SecretKey]. The store never writes plaintext tokens.
 */
interface SecretCipher {
    fun encrypt(plain: ByteArray, aad: ByteArray): ByteArray
    fun decrypt(blob: ByteArray, aad: ByteArray): ByteArray
}

class AesGcmCipher(private val key: SecretKey) : SecretCipher {
    private val rng = SecureRandom()
    override fun encrypt(plain: ByteArray, aad: ByteArray): ByteArray {
        val iv = ByteArray(12).also(rng::nextBytes)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv)); updateAAD(aad) }
        return iv + c.doFinal(plain)
    }
    override fun decrypt(blob: ByteArray, aad: ByteArray): ByteArray {
        require(blob.size > 12 + 16) { "corrupt" }
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, blob.copyOfRange(0, 12))); updateAAD(aad)
        }
        return c.doFinal(blob, 12, blob.size - 12)
    }
}
