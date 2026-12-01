package app.helix.offline

import app.helix.auth.SecretCipher
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Wave VI (D-3): encryption at rest for downloaded media, with random access so playback can seek, and written
 * **while the bytes arrive** so no plaintext copy of the media is ever put in storage.
 *
 * Format: `HXE2` | chunkSize (u32) | plainLength (u64) | wrappedKeyLen (u16) | wrappedKey | records…
 * A record is `nonce (12) | AES-256-GCM(up to [CHUNK] plaintext bytes) | tag (16)`. The data key is random per file
 * and wrapped by the app's [SecretCipher] (Keystore-backed on Android), bound to the file's id. Every record has a
 * fresh random nonce, so rewriting a record after an interruption never reuses one. The record index and the total
 * length are authenticated, so records cannot be reordered, truncated or swapped between files without detection.
 *
 * This protects the bytes from other apps, backups and a copied file. It is NOT DRM: the app itself decrypts for
 * playback, and a person with root on their own device can reach the key material in use.
 */
class MediaVault(private val wrapper: SecretCipher, private val rng: SecureRandom = SecureRandom()) {
    companion object {
        const val CHUNK = 64 * 1024
        private const val NONCE = 12
        private const val TAG = 16
        private val MAGIC = "HXE2".toByteArray()
        private const val RECORD = NONCE + CHUNK + TAG
    }

    private class Header(val plainLength: Long, val key: SecretKeySpec, val dataOffset: Long) {
        val records: Long get() = (plainLength + CHUNK - 1) / CHUNK
        val fileLength: Long get() = dataOffset + plainLength + records * (NONCE + TAG)
        fun plainSize(index: Long) = minOf(CHUNK.toLong(), plainLength - index * CHUNK).toInt()
        fun offset(index: Long) = dataOffset + index * RECORD
    }

    private fun aad(h: Header, fileId: String, index: Long) = "helix-media-v2|$fileId|${h.plainLength}|$index".toByteArray()
    private fun keyAad(fileId: String) = "helix-media-key|$fileId".toByteArray()

    private fun writeRecord(raf: RandomAccessFile, h: Header, fileId: String, index: Long, plain: ByteArray, len: Int) {
        val nonce = ByteArray(NONCE).also(rng::nextBytes)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, h.key, GCMParameterSpec(TAG * 8, nonce)); updateAAD(aad(h, fileId, index)) }
        val sealed = c.doFinal(plain, 0, len)
        raf.seek(h.offset(index)); raf.write(nonce); raf.write(sealed)
    }

    private fun readRecord(raf: RandomAccessFile, h: Header, fileId: String, index: Long): ByteArray {
        val rec = ByteArray(NONCE + h.plainSize(index) + TAG)
        return try {
            raf.seek(h.offset(index)); raf.readFully(rec)
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, h.key, GCMParameterSpec(TAG * 8, rec, 0, NONCE)); updateAAD(aad(h, fileId, index)) }
            c.doFinal(rec, NONCE, rec.size - NONCE)
        } catch (e: Exception) { throw IOException("media_chunk_corrupt") }
    }

    private fun readHeader(raf: RandomAccessFile, fileId: String): Header {
        raf.seek(0)
        val m = ByteArray(4); raf.readFully(m); if (!m.contentEquals(MAGIC)) throw IOException("not_encrypted_media")
        val chunk = raf.readInt(); val len = raf.readLong(); val wl = raf.readUnsignedShort()
        if (chunk != CHUNK || len < 0 || wl > 1024) throw IOException("bad_header")
        val wrapped = ByteArray(wl); raf.readFully(wrapped)
        val key = try { wrapper.decrypt(wrapped, keyAad(fileId)) } catch (e: Exception) { throw IOException("key_unwrap_failed") }
        return Header(len, SecretKeySpec(key, "AES"), raf.filePointer)
    }

    private fun createHeader(raf: RandomAccessFile, fileId: String, plainLength: Long): Header {
        val key = ByteArray(32).also(rng::nextBytes)
        val wrapped = wrapper.encrypt(key, keyAad(fileId))
        raf.setLength(0); raf.seek(0)
        raf.write(MAGIC); raf.writeInt(CHUNK); raf.writeLong(plainLength); raf.writeShort(wrapped.size); raf.write(wrapped)
        return Header(plainLength, SecretKeySpec(key, "AES"), raf.filePointer).also { key.fill(0) }
    }

    /** True when [file] starts like a vault file (it may still be incomplete or damaged). */
    fun isVaultFile(file: File): Boolean = try { RandomAccessFile(file, "r").use { r -> ByteArray(4).also(r::readFully).contentEquals(MAGIC) } } catch (e: Exception) { false }

    /** Plain length of a COMPLETE encrypted copy, or null if the file is missing records or not ours. Cheap: header only. */
    fun plainLength(file: File, fileId: String): Long? = try {
        RandomAccessFile(file, "r").use { r -> readHeader(r, fileId).let { h -> if (r.length() == h.fileLength) h.plainLength else null } }
    } catch (e: Exception) { null }

    /** Records of [h] that are fully on disk. The last one is checked, in case a write was cut off mid-record. */
    private fun intactRecords(raf: RandomAccessFile, h: Header, fileId: String): Long {
        if (raf.length() >= h.fileLength) return h.records
        var n = ((raf.length() - h.dataOffset).coerceAtLeast(0) / RECORD).coerceAtMost(h.records)
        while (n > 0 && runCatching { readRecord(raf, h, fileId, n - 1) }.isFailure) n--
        return n
    }

    /** Plaintext bytes safely stored in an unfinished copy: where a resumed download continues from. */
    fun persistedLength(file: File, fileId: String): Long = try {
        RandomAccessFile(file, "r").use { r -> val h = readHeader(r, fileId); minOf(h.plainLength, intactRecords(r, h, fileId) * CHUNK) }
    } catch (e: Exception) { 0 }

    /**
     * Open [file] to receive a copy of exactly [expectedLength] plaintext bytes, continuing an earlier attempt when it
     * matches. Only whole records are written; up to one chunk stays in memory and is fetched again after an interruption.
     */
    fun openSink(file: File, fileId: String, expectedLength: Long): ByteSink = Sink(file, fileId, expectedLength)

    private inner class Sink(file: File, private val fileId: String, private val expected: Long) : ByteSink {
        private val raf = RandomAccessFile(file, "rw")
        private var header: Header
        private var index: Long
        private val buf = ByteArray(CHUNK)
        private var buffered = 0

        init {
            val existing = runCatching { readHeader(raf, fileId) }.getOrNull()?.takeIf { it.plainLength == expected }
            if (existing == null) { header = createHeader(raf, fileId, expected); index = 0 }
            else {
                header = existing; index = intactRecords(raf, existing, fileId)
                if (index < existing.records) raf.setLength(existing.offset(index))
            }
        }

        private val persisted: Long get() = minOf(expected, index * CHUNK)
        override val length: Long get() = persisted + buffered
        override fun restart() { header = createHeader(raf, fileId, expected); index = 0; buffered = 0 }

        override fun write(b: ByteArray, off: Int, len: Int) {
            if (length + len > expected) throw SinkOverflow()
            var done = 0
            while (done < len) {
                val n = minOf(len - done, CHUNK - buffered)
                System.arraycopy(b, off + done, buf, buffered, n); buffered += n; done += n
                if (buffered == CHUNK || persisted + buffered == expected) { writeRecord(raf, header, fileId, index, buf, buffered); index++; buffered = 0 }
            }
        }

        override fun close() { buf.fill(0); raf.close() }
    }

    /** Encrypt an existing plaintext file (used once, to secure copies made before encryption existed). */
    fun encryptFile(plain: File, out: File, fileId: String) {
        out.delete()
        openSink(out, fileId, plain.length()).use { sink ->
            plain.inputStream().use { s -> val b = ByteArray(CHUNK); while (true) { val n = s.read(b); if (n < 0) break; sink.write(b, 0, n) } }
        }
    }

    /** Random-access reader. Close it when done. Throws [IOException] if any record fails authentication. */
    fun open(file: File, fileId: String): Reader = Reader(RandomAccessFile(file, "r"), fileId)

    inner class Reader internal constructor(private val raf: RandomAccessFile, private val fileId: String) : AutoCloseable {
        private val h = try { readHeader(raf, fileId).also { if (raf.length() != it.fileLength) throw IOException("media_truncated") } }
            catch (e: IOException) { raf.close(); throw e }
        val length: Long get() = h.plainLength
        private var cachedIdx = -1L; private var cached = ByteArray(0)

        private fun chunk(i: Long): ByteArray {
            if (i != cachedIdx) { cached = readRecord(raf, h, fileId, i); cachedIdx = i }
            return cached
        }

        /** Read up to [len] bytes at plaintext [position]; returns bytes read, or -1 at end of file. */
        @Synchronized fun readAt(position: Long, dst: ByteArray, off: Int, len: Int): Int {
            if (position >= h.plainLength) return -1
            var done = 0; var pos = position
            while (done < len && pos < h.plainLength) {
                val c = chunk(pos / CHUNK); val inChunk = (pos % CHUNK).toInt()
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

    /** SHA-256 of the decrypted content, or null if the copy is incomplete or fails authentication. */
    fun sha256(file: File, fileId: String): String? = try {
        val md = MessageDigest.getInstance("SHA-256")
        decryptTo(file, fileId, object : java.io.OutputStream() {
            override fun write(b: Int) { md.update(b.toByte()) }
            override fun write(b: ByteArray, off: Int, len: Int) { md.update(b, off, len) }
        })
        md.digest().joinToString("") { "%02x".format(it) }
    } catch (e: IOException) { null }

    /** Small sidecar assets (subtitles) are sealed whole with the wrapping cipher, bound to [assetId]. */
    fun sealText(text: String, assetId: String): ByteArray = wrapper.encrypt(text.toByteArray(), "helix-asset|$assetId".toByteArray())
    fun openText(blob: ByteArray, assetId: String): String? = try { String(wrapper.decrypt(blob, "helix-asset|$assetId".toByteArray())) } catch (e: Exception) { null }
}

/** The last known place in a title for one member on this device, and the Home revision it was based on. */
data class LocalPosition(val seconds: Double, val revision: Int? = null)

/** Last position reached on this device. Survives a successful sync, so offline replay resumes where it stopped. */
interface LocalPositionStore {
    fun get(profileId: String, mediaItemId: String): LocalPosition?
    fun put(profileId: String, mediaItemId: String, position: LocalPosition)
    fun remove(profileId: String, mediaItemId: String)

    /** Record what the Home said. A finished title is forgotten, so replaying it starts from the beginning. */
    fun noteHome(profileId: String, mediaItemId: String, seconds: Double, completed: Boolean, revision: Int) {
        if (completed) remove(profileId, mediaItemId) else put(profileId, mediaItemId, LocalPosition(seconds, revision))
    }
}
class InMemoryLocalPositions : LocalPositionStore {
    private val m = HashMap<Pair<String, String>, LocalPosition>()
    @Synchronized override fun get(profileId: String, mediaItemId: String) = m[profileId to mediaItemId]
    @Synchronized override fun put(profileId: String, mediaItemId: String, position: LocalPosition) { m[profileId to mediaItemId] = position }
    @Synchronized override fun remove(profileId: String, mediaItemId: String) { m.remove(profileId to mediaItemId) }
}
class FileLocalPositions(private val root: File) : LocalPositionStore {
    private fun f(p: String) = File(File(root, p.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.ifEmpty { "_" }), "positions.properties")
    private fun load(p: String) = java.util.Properties().apply { f(p).takeIf { it.isFile }?.let { runCatching { it.inputStream().use(::load) } } }
    @Synchronized override fun get(profileId: String, mediaItemId: String): LocalPosition? {
        val parts = load(profileId).getProperty(mediaItemId)?.split('|') ?: return null
        return parts[0].toDoubleOrNull()?.let { LocalPosition(it, parts.getOrNull(1)?.toIntOrNull()) }
    }
    @Synchronized private fun save(p: String, props: java.util.Properties) {
        val t = f(p); t.parentFile.mkdirs(); val tmp = File(t.parentFile, "positions.tmp")
        tmp.outputStream().use { props.store(it, null) }
        java.nio.file.Files.move(tmp.toPath(), t.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE)
    }
    @Synchronized override fun put(profileId: String, mediaItemId: String, position: LocalPosition) {
        save(profileId, load(profileId).apply { setProperty(mediaItemId, "${position.seconds}|${position.revision ?: ""}") })
    }
    @Synchronized override fun remove(profileId: String, mediaItemId: String) { save(profileId, load(profileId).apply { remove(mediaItemId) }) }
}
