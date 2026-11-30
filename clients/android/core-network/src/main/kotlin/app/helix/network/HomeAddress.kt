package app.helix.network

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Explicitly scoped cleartext allowance for isolated development/qualification Homes ONLY.
 * Production builds construct [HelixHttp] with the default (empty) value, so cleartext is impossible there.
 */
data class DevelopmentExceptions(val cleartextHosts: Set<String> = emptySet())

object HomeAddress {
    /**
     * Normalises user input ("home.example.com", "https://home.example.com:8443/") into a base URL.
     * Rules: https only; no credentials in the URL; no query/fragment; cleartext http only for hosts
     * explicitly listed in [dev].
     */
    fun parse(input: String, dev: DevelopmentExceptions = DevelopmentExceptions()): HttpUrl {
        val trimmed = input.trim()
        if (trimmed.isEmpty() || trimmed.length > 255) throw ApiException.InsecureAddress("Enter the address of your Helix Home.")
        val withScheme = if (trimmed.contains("://")) trimmed else "https://$trimmed"
        val url = withScheme.toHttpUrlOrNull() ?: throw ApiException.InsecureAddress("That doesn't look like a valid address.")
        if (url.username.isNotEmpty() || url.password.isNotEmpty())
            throw ApiException.InsecureAddress("Don't include a username or password in the address.")
        if (url.query != null || url.fragment != null)
            throw ApiException.InsecureAddress("Enter only the address, without extra parameters.")
        if (!url.isHttps && url.host !in dev.cleartextHosts)
            throw ApiException.InsecureAddress("Helix needs a secure (https) connection to your Home.")
        // Keep only scheme://host:port/<path-prefix>/ so API paths are appended predictably.
        return url.newBuilder().build().let { u ->
            if (u.encodedPath.endsWith("/")) u else u.newBuilder().addPathSegment("").build()
        }
    }
}
