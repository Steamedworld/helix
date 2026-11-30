package app.helix.offline

import app.helix.auth.SecretCipher
import app.helix.model.HelixJson
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.Base64

/** Persistence for offline metadata. Implementations must survive process death (crash-safe writes). */
interface DownloadStore {
    fun list(profileId: String): List<DownloadRecord>
    fun get(profileId: String, localId: String): DownloadRecord? = list(profileId).firstOrNull { it.localId == localId }
    fun put(record: DownloadRecord)
    fun remove(profileId: String, localId: String)
    fun removeProfile(profileId: String)
}

class InMemoryDownloadStore : DownloadStore {
    private val m = LinkedHashMap<String, MutableMap<String, DownloadRecord>>()
    @Synchronized override fun list(profileId: String) = m[profileId]?.values?.toList() ?: emptyList()
    @Synchronized override fun put(record: DownloadRecord) { m.getOrPut(record.profileId) { LinkedHashMap() }[record.localId] = record }
    @Synchronized override fun remove(profileId: String, localId: String) { m[profileId]?.remove(localId) }
    @Synchronized override fun removeProfile(profileId: String) { m.remove(profileId) }
}

/**
 * One index file per household member under [root]/<profile>/index.json, written atomically (temp file + rename).
 * With a [cipher] the index (titles, ids, lease ids) is AES-GCM encrypted — on Android with the Keystore-backed
 * cipher, so offline metadata is not readable from a backup or another app.
 */
class FileDownloadStore(private val root: File, private val cipher: SecretCipher? = null) : DownloadStore {
    private val aad = "helix-offline-v1".toByteArray()
    private fun index(p: String) = File(File(root, safe(p)), "index.json")
    private fun safe(p: String) = p.filter { it.isLetterOrDigit() || it == '-' || it == '_' }.ifEmpty { "_" }

    @Synchronized override fun list(profileId: String): List<DownloadRecord> {
        val f = index(profileId); if (!f.isFile) return emptyList()
        return try {
            val raw = f.readBytes()
            val text = if (cipher != null) String(cipher.decrypt(Base64.getDecoder().decode(raw), aad)) else String(raw)
            HelixJson.decodeFromString(ListSerializer(DownloadRecord.serializer()), text)
        } catch (e: Exception) { emptyList() } // unreadable index: treated as empty, never crashes the app
    }
    @Synchronized private fun write(profileId: String, records: List<DownloadRecord>) {
        val f = index(profileId); f.parentFile.mkdirs()
        val json = HelixJson.encodeToString(ListSerializer(DownloadRecord.serializer()), records)
        val bytes = if (cipher != null) Base64.getEncoder().encode(cipher.encrypt(json.toByteArray(), aad)) else json.toByteArray()
        val tmp = File(f.parentFile, "index.json.tmp"); tmp.writeBytes(bytes)
        java.nio.file.Files.move(tmp.toPath(), f.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE)
    }
    @Synchronized override fun put(record: DownloadRecord) { write(record.profileId, list(record.profileId).filter { it.localId != record.localId } + record) }
    @Synchronized override fun remove(profileId: String, localId: String) { write(profileId, list(profileId).filter { it.localId != localId }) }
    @Synchronized override fun removeProfile(profileId: String) { File(root, safe(profileId)).takeIf { it.isDirectory }?.deleteRecursively() }
}
