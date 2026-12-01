package app.helix.android

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener

/** Plaintext view of something stored encrypted. Bytes are decrypted into memory only, as they are read. */
interface OfflineAsset : java.io.Closeable {
    val length: Long
    fun readAt(position: Long, dst: ByteArray, off: Int, len: Int): Int
}

const val OFFLINE_SCHEME = "helix-offline"

/** Serves `helix-offline://` URIs to Media3 with random access, so seeking works without a plaintext file. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
private class VaultDataSource(private val open: (Uri) -> OfflineAsset?) : BaseDataSource(false) {
    private var asset: OfflineAsset? = null
    private var uri: Uri? = null
    private var position = 0L
    private var remaining = 0L

    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        val a = open(dataSpec.uri) ?: throw DataSourceException(PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND)
        asset = a; uri = dataSpec.uri; position = dataSpec.position
        if (position > a.length) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        remaining = if (dataSpec.length == C.LENGTH_UNSET.toLong()) a.length - position else minOf(dataSpec.length, a.length - position)
        transferStarted(dataSpec)
        return remaining
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (remaining == 0L) return C.RESULT_END_OF_INPUT
        val n = asset!!.readAt(position, buffer, offset, minOf(length.toLong(), remaining).toInt())   // IOException if damaged
        if (n <= 0) return C.RESULT_END_OF_INPUT
        position += n; remaining -= n; bytesTransferred(n)
        return n
    }

    override fun getUri(): Uri? = uri

    override fun close() {
        uri = null
        val a = asset ?: return
        asset = null
        try { a.close() } finally { transferEnded() }
    }
}

/** Routes offline URIs to the vault and everything else to [network] (which also handles plain files). */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class OfflineAwareDataSourceFactory(private val network: DataSource.Factory, private val assets: (Uri) -> OfflineAsset?) : DataSource.Factory {
    override fun createDataSource(): DataSource = object : DataSource {
        private val remote = network.createDataSource()
        private val local = VaultDataSource(assets)
        private var active: DataSource? = null
        override fun addTransferListener(transferListener: TransferListener) { remote.addTransferListener(transferListener); local.addTransferListener(transferListener) }
        override fun open(dataSpec: DataSpec): Long = (if (dataSpec.uri.scheme == OFFLINE_SCHEME) local else remote).also { active = it }.open(dataSpec)
        override fun read(buffer: ByteArray, offset: Int, length: Int) = active!!.read(buffer, offset, length)
        override fun getUri() = active?.uri
        override fun getResponseHeaders() = active?.responseHeaders ?: emptyMap()
        override fun close() { try { active?.close() } finally { active = null } }
    }
}
