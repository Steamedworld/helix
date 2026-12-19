package app.helix.auth

import java.io.File
import kotlin.test.*

/**
 * Helix-controlled code must not log, and must not turn on HTTP logging that would carry Authorization headers,
 * passwords, setup tokens or refresh tokens. Key presses that the Android framework itself logs are outside this
 * guarantee (see docs/wave-x). Sensitive entry fields must use a masked, password-typed field.
 */
class NoCredentialLoggingTest {
    private val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "settings.gradle.kts").isFile && File(it, "core-auth").isDirectory }
    private val sources = root.walkTopDown().onEnter { it.name != "build" && it.name != ".gradle" }
        .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.invariantSeparatorsPath }.toList()

    @Test fun thereAreSourcesToScan() { assertTrue(sources.size > 50, "found ${sources.size}") }

    @Test fun noApplicationLoggingOfAnyKind() {
        val bad = Regex("""\b(android\.util\.)?Log\.(v|d|i|w|e|wtf)\(|\bprintln\(|\bprint\(|printStackTrace\(|Timber\.|java\.util\.logging|HttpLoggingInterceptor|addInterceptor\(\s*Logging""")
        val hits = sources.flatMap { f -> f.readLines().mapIndexedNotNull { i, l -> if (bad.containsMatchIn(l.substringBefore("//"))) "${f.relativeTo(root)}:${i + 1}" else null } }
        assertEquals(emptyList(), hits)
    }

    @Test fun passwordFieldsAreMaskedAndPasswordTyped() {
        val entry = File(root, "cinema-ui/src/main/kotlin/app/helix/cinema/phone/Entry.kt").readText()
        assertTrue("PasswordVisualTransformation" in entry && "KeyboardType.Password" in entry)
        val tv = File(root, "cinema-ui/src/main/kotlin/app/helix/cinema/tv/TvScreens.kt").readText()
        assertTrue("PasswordVisualTransformation" in tv && "KeyboardType.Password" in tv)
    }

    @Test fun credentialTypesDoNotPrintTheirSecrets() {
        // A data class prints its fields in toString(): secrets must not live in one without an override.
        val hits = sources.flatMap { f -> f.readLines().withIndex().filter { (_, l) -> Regex("""data class \w+\(.*\b(password|refreshToken|accessToken|setupToken|passphrase)\b\s*:""", RegexOption.IGNORE_CASE).containsMatchIn(l) }
            .filter { (i, _) -> "override fun toString" !in f.readLines().drop(i).take(12).joinToString("\n") }.map { "${f.relativeTo(root)}:${it.index + 1}" } }
        assertEquals(emptyList(), hits, "data classes carrying a secret need a redacting toString()")
    }
}

class CredentialToStringTest {
    @Test fun requestsNeverPrintSecrets() {
        assertFalse("s3cretpw" in app.helix.model.NativeLoginRequest("a", "s3cretpw", app.helix.model.DeviceInfo("d", "android_phone")).toString())
        assertFalse("tok123" in app.helix.model.RefreshRequest("tok123").toString())
    }
}
