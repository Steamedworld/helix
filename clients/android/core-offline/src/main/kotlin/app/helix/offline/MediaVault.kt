package app.helix.offline

import app.helix.auth.SecretCipher
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Wave VI (D-3): encryption at rest for downloaded media, with random access so playback can seek.
 *
 * Format: `HXE1` | chunkSize (u32) | plainLength (u64) | nonceBase (4) | wrappedKeyLen (u16) | wrappedKey | chunks…
 * Each chunk is AES-256-GCM over up to [CHUNK] plaintext bytes, with a fresh random per-file data key. The data key is
 * wrapped by the app's [SecretCipher] (Keystore-backed on Android), bound to the file's id. The nonce is
 * nonceBase || chunkIndex and the chunk index is also authenticated, so chunks cannot be reordered, dropped or swapped
 * between files without detection.
 *
 * This protects the bytes from other apps, backups and a copied file. It is NOT DRM: the app itself decrypts for playback,
 * and a person with root on their own device can reach the key material in use.
 */
class MediaVault(private val wrapper: SecretCipher, private val rng: SecureRandom = SecureRandom()) {
    companion object {
        const val CHUNK = 64 * 1024
        private const val TAG = 16
        private val MAGIC = "HXE1".toByteArray()
    }

    private class Header(val chunk: Int, val plainLength: Long, val nonceBase: ByteArray, val key: SecretKeySpec, val dataOffset: Long)

    private fun nonce(base: ByteArray, index: Long) = ByteBuffer.allocate(12).put(base).putLong(index).array()
    private fun aad(fileId: String, index: Long) = ("helix-media-v1|$fileId|$index").toByteArray()
    private fun gcm(mode: Int, h: Header, fileId: String, index: Long): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply { init(mode, h.key, GCMParameterSpec(TAG * 8, nonce(h.nonceBase, index))); updateAAD(aad(fileId, index)) }

    /** Encrypt [plain] into [out] (replaced atomically by the caller). [fileId] binds the ciphertext to one copy. */
    fun encryptFile(plain: File, out: File, fileId: String) {
        val key = ByteArray(32).also(rng::nextBytes); val base = ByteArray(4).also(rng::nextBytes)
        val wrapped = wrapper.encrypt(key, "helix-media-key|$fileId".toByteArray())
        val len = plain.length()
        RandomAccessFile(out, "rw").use { o ->
            o.setLength(0)
            o.write(MAGIC); o.writeInt(CHUNK); o.writeLong(len); o.write(base); o.writeShort(wrapped.size); o.write(wrapped)
            val h = Header(CHUNK, len, base, SecretKeySpec(key, "AES"), 0)
            plain.inputStream().use { s ->
                val buf = ByteArray(CHUNK); var idx = 0L
                while (true) {
                    var n = 0
                    while (n < CHUNK) { val r = s.read(buf, n, CHUNK - n); if (r < 0) break; n += r }
                    if (n == 0) break
                    o.write(gcm(Cipher.ENCRYPT_MODE, h, fileId, idx).doFinal(buf, 0, n)); idx++
                    if (n < CHUNK) break
                }
            }
        }
        key.fill(0)
    }

    private fun readHeader(raf: RandomAccessFile, fileId: String): Header {
        raf.seek(0)
        val m = ByteArray(4); raf.readFully(m); if (!m.contentEquals(MAGIC)) throw IOException("not_encrypted_media")
        val chunk = raf.readInt(); val len = raf.readLong(); val base = ByteArray(4); raf.readFully(base)
        val wl = raf.readUnsignedShort(); if (chunk <= 0 || chunk > 1 shl 24 || len < 0 || wl > 1024) throw IOException("bad_header")
        val wrapped = ByteArray(wl); raf.readFully(wrapped)
        val key = try { wrapper.decrypt(wrapped, "helix-media-key|$fileId".toByteArray()) } catch (e: Exception) { throw IOException("key_unwrap_failed") }
        return Header(chunk, len, base, SecretKeySpec(key, "AES"), raf.filePointer)
    }

    /** Plain length of an encrypted copy, or null if the file is not a valid vault file. Cheap: header only. */
    fun plainLength(file: File, fileId: String): Long? = try { RandomAccessFile(file, "r").use { readHeader(it, fileId).plainLength } } catch (e: Exception) { null }

    /** Random-access reader. Close it when done. Throws [IOException] if any chunk fails authentication. */
    fun open(file: File, fileId: String): Reader = Reader(RandomAccessFile(file, "r"), fileId)

    inner class Reader internal constructor(private val raf: RandomAccessFile, private val fileId: String) : AutoCloseable {
        private val h = readHeader(raf, fileId)
        val length: Long get() = h.plainLength
        private var cachedIdx = -1L; private var cached = ByteArray(0)

        private fun chunk(i: Long): ByteArray {
            if (i == cachedIdx) return cached
            val start = h.plainLength.coerceAtMost(i * h.chunk); val plainN = (h.plainLength - start).coerceAtMost(h.chunk.toLong()).toInt()
            raf.seek(h.dataOffset + i * (h.chunk + TAG))
            val ct = ByteArray(plainN + TAG); raf.readFully(ct)
            val p = try { gcm(Cipher.DECRYPT_MODE, h, fileId, i).doFinal(ct) } catch (e: Exception) { throw IOException("media_chunk_corrupt") }
            cachedIdx = i; cached = p; return p
        }

        /** Read up to [len] bytes at plaintext [position]; returns bytes read, or -1 at end of file. */
        @Synchronized fun readAt(position: Long, dst: ByteArray, off: Int, len: Int): Int {
            if (position >= h.plainLength) return -1
            var done = 0; var pos = position
            while (done < len && pos < h.plainLength) {
                val c = chunk(pos / h.chunk); val inChunk = (pos % h.chunk).toInt()
                val n = minOf(len - done, c.size - inChunk); System.arraycopy(c, inChunk, dst, off + done, n); done += n; pos += n
            }
            return done
        }
        override fun close() = raf.close()
    }

    /** Whole-file decrypt for verification and tests (streams; never loads the file into memory). */
    fun decryptTo(file: File, fileId: String, sink: java.io.OutputStream) {
        open(file, fileId).use { r -> val b = ByteArray(CHUNK); var pos = 0L; while (true) { val n = r.readAt(pos, b, 0, b.size); if (n < 0) break; sink.write(b, 0, n); pos += n } }
    }
}

/** Last position reached on this device for an offline title. Survives a successful sync, so replay resumes where it stopped. */
interface LocalPositionStore {
    fun get(profileId: String, mediaItemId: String): Double?
    fun put(profileId: String, mediaItemId: String, seconds: Double)
    fun remove(profileId: String, mediaItemId: String)
}
class InMemoryLocalPositions : LocalPositionStore {
    private val m = HashMap<Pair<String, String>, Double>()
    @Synchronized override fun get(profileId: String, mediaItemId: String) = m[profileId to mediaItemId]
    @Synchronized override fun put(profileId: String, mediaItemId: String, seconds: Double) { m[profileId to mediaItemId] = seconds }
    @Synchronized override fun remove(profileId: String, mediaItemId: String) { m.remove(profileId to mediaItemId) }
}
class FileLocalPositions(private val root: File) : LocalPositionStore {
    private fun f(p: String) = File(File(root, p.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.ifEmpty { "_" }), "positions.properties")
    private fun load(p: String) = java.util.Properties().apply { f(p).takeIf { it.isFile }?.let { runCatching { it.inputStream().use(::load) } } }
    @Synchronized override fun get(profileId: String, mediaItemId: String) = load(profileId).getProperty(mediaItemId)?.toDoubleOrNull()
    @Synchronized private fun save(p: String, props: java.util.Properties) {
        val t = f(p); t.parentFile.mkdirs(); val tmp = File(t.parentFile, "positions.tmp")
        tmp.outputStream().use { props.store(it, null) }
        java.nio.file.Files.move(tmp.toPath(), t.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE)
    }
    @Synchronized override fun put(profileId: String, mediaItemId: String, seconds: Double) { save(profileId, load(profileId).apply { setProperty(mediaItemId, seconds.toString()) }) }
    @Synchronized override fun remove(profileId: String, mediaItemId: String) { save(profileId, load(profileId).apply { remove(mediaItemId) }) }
}
