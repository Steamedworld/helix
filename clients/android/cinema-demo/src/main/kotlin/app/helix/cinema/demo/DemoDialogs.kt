package app.helix.cinema.demo

import app.helix.cinema.tv.TvDialog

/** The television's review dialogs, with the fixture copy. Every button just closes the dialog. Debug builds only. */
object DemoDialogs {
    val Conflict = TvDialog("TWO PLACES · MERIDIAN · S1 E2", "Where do you want to resume?", "Your Home has 12:40. The kitchen tablet, watched offline, has 31:05. Nothing is overwritten until you choose.", listOf("Keep the Home’s · 12:40" to {}, "Use the tablet’s · 31:05" to {}, "Decide later" to {}))
    val Unreachable = TvDialog("ALDER ROW · LAST REACHED 19:52", "Can’t reach your Home", "This television plays only from your Home, so nothing can start until it answers. Helix tries again every 30 seconds.", listOf("Try again" to {}, "Use a different Home" to {}))
    val Interruption = TvDialog("PLAYBACK INTERRUPTED · PLACE KEPT AT 0:00:00", "This Home stopped responding", "Another copy of the same cut is available.", listOf("Continue from Okafor Home" to {}, "Try again" to {}, "Stop" to {}))
    val Handoff = TvDialog("HELIX CONNECT · INES’S PHONE", "Ines’s phone wants to play Perihelion here", "It will start where the phone stopped, at 1:19:22. Nothing changes on this television until you accept.", listOf("Play here" to {}, "Not now" to {}), attention = false)
}
