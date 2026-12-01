package app.helix.offline

/** What to turn on when an offline copy starts: the audio track id (or null for the file's default) and the subtitle track id (or null for none). */
data class TrackChoice(val audioId: String?, val subtitleId: String?)

/**
 * Pure, device-independent rule for choosing tracks of a downloaded copy from the member's [TrackPreferences].
 * Language matching is on the primary subtag (`en` matches `eng`/`en-US`) because Homes report both ISO forms.
 */
object TrackSelector {
    private fun key(lang: String?): String? {
        val l = lang?.trim()?.lowercase()?.substringBefore('-')?.substringBefore('_') ?: return null
        if (l.isEmpty()) return null
        return ALIASES[l] ?: l
    }
    private val ALIASES = mapOf("eng" to "en", "spa" to "es", "fra" to "fr", "fre" to "fr", "deu" to "de", "ger" to "de", "ita" to "it", "por" to "pt", "jpn" to "ja", "kor" to "ko", "zho" to "zh", "chi" to "zh", "rus" to "ru", "ara" to "ar", "hin" to "hi", "nld" to "nl", "dut" to "nl", "swe" to "sv", "nor" to "no", "dan" to "da", "fin" to "fi", "pol" to "pl", "tur" to "tr")

    fun choose(copy: DownloadRecord, prefs: TrackPreferences): TrackChoice {
        val audio = prefs.audioLanguage?.let { want -> copy.audioTracks.firstOrNull { key(it.language) == key(want) } }
            ?: copy.audioTracks.firstOrNull { it.isDefault } ?: copy.audioTracks.firstOrNull()
        val subs = copy.subtitleTracks
        val sub = when (prefs.subtitleMode) {
            SubtitleMode.OFF -> null
            SubtitleMode.FORCED_ONLY -> {
                // Forced subtitles (foreign dialogue) in the chosen audio language, else any forced one.
                val lang = key(audio?.language)
                subs.firstOrNull { it.isForced && key(it.language) == lang } ?: subs.firstOrNull { it.isForced }
            }
            SubtitleMode.ON -> {
                val want = key(prefs.subtitleLanguage)
                // Prefer a full (non-forced) track in the wanted language, then hearing-impaired, then any in that language; else the default.
                subs.filter { key(it.language) == want && want != null }.let { m -> m.firstOrNull { !it.isForced && !it.isHearingImpaired } ?: m.firstOrNull { !it.isForced } ?: m.firstOrNull() }
                    ?: subs.firstOrNull { it.isDefault && !it.isForced }
            }
        }
        return TrackChoice(audio?.id, sub?.id)
    }
}

/** The member's choices on the Home, used on a device where they have not picked anything yet. */
fun trackPreferencesFromHome(audioLanguage: String?, subtitleLanguage: String?, subtitleMode: String) = TrackPreferences(
    audioLanguage, subtitleLanguage, when (subtitleMode) { "off" -> SubtitleMode.OFF; "always" -> SubtitleMode.ON; else -> SubtitleMode.FORCED_ONLY },
)

/** Per-member track preferences. The Android layer persists them with the member's other settings. */
interface TrackPreferenceStore {
    fun get(profileId: String): TrackPreferences
    fun put(profileId: String, prefs: TrackPreferences)
}
class InMemoryTrackPreferenceStore : TrackPreferenceStore {
    private val m = java.util.concurrent.ConcurrentHashMap<String, TrackPreferences>()
    override fun get(profileId: String) = m[profileId] ?: TrackPreferences()
    override fun put(profileId: String, prefs: TrackPreferences) { m[profileId] = prefs }
}
