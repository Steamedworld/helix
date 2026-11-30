package app.helix.android

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import app.helix.auth.AesGcmCipher
import app.helix.auth.SecretCipher
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * AES-256-GCM key held in the Android Keystore (hardware/TEE backed where the device has it). The key is
 * non-exportable: the app can use it but never read it, so a copied app-data directory is useless elsewhere.
 * No user-auth requirement: playback must resume without prompting.
 */
class AndroidKeystoreCipher(private val alias: String = "helix_session_v1") : SecretCipher {
    private val delegate: AesGcmCipher by lazy { AesGcmCipher(key()) }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).setRandomizedEncryptionRequired(false).build(),
        )
        return gen.generateKey()
    }

    // AesGcmCipher supplies its own random IV; the Keystore key must therefore allow caller-provided IVs.
    override fun encrypt(plain: ByteArray, aad: ByteArray) = delegate.encrypt(plain, aad)
    override fun decrypt(blob: ByteArray, aad: ByteArray) = delegate.decrypt(blob, aad)
}
