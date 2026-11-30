package app.helix.tv

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.unit.dp
import app.helix.android.*
import app.helix.data.ItemCard
import app.helix.design.HelixRadius

/**
 * Remembers which item had focus on each screen so returning (Back from details or the player) puts the
 * viewer where they were instead of at the top-left. Process-local and never persisted.
 */
object FocusMemory {
    private val last = mutableMapOf<String, String>()
    fun remember(screen: String, id: String) { last[screen] = id }
    fun recall(screen: String): String? = last[screen]
    fun clear() = last.clear()
}

/** A focusable surface: visible focus ring + scale, activated with D-pad center/enter. */
@Composable
fun Focusable(
    onClick: () -> Unit, modifier: Modifier = Modifier, screen: String? = null, id: String? = null,
    initialFocus: Boolean = false, content: @Composable BoxScope.(focused: Boolean) -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused) 1.06f else 1f, label = "focus-scale")
    val req = remember { FocusRequester() }
    val shouldRestore = screen != null && id != null && FocusMemory.recall(screen) == id
    LaunchedEffect(Unit) { if (initialFocus || shouldRestore) runCatching { req.requestFocus() } }
    Box(
        modifier.scale(scale).focusRequester(req)
            .onFocusChanged { focused = it.isFocused; if (it.isFocused && screen != null && id != null) FocusMemory.remember(screen, id) }
            .border(BorderStroke(if (focused) 3.dp else 0.dp, HelixPalette.Accent), RoundedCornerShape(HelixRadius.R2.dp))
            .clickable(onClick = onClick),
        content = { content(focused) },
    )
}

@Composable
fun TvButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, initialFocus: Boolean = false, primary: Boolean = false) {
    Focusable(onClick, modifier.heightIn(min = 56.dp), initialFocus = initialFocus) { focused ->
        Surface(color = if (primary || focused) HelixPalette.Accent else HelixPalette.Bg3, shape = RoundedCornerShape(HelixRadius.R2.dp)) {
            Text(label, Modifier.padding(horizontal = 24.dp, vertical = 14.dp), style = MaterialTheme.typography.titleMedium,
                color = if (primary || focused) HelixPalette.AccentInk else HelixPalette.Ink1)
        }
    }
}

@Composable
fun TvCard(item: ItemCard, screen: String, media: (String?) -> String?, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    Focusable(onOpen, modifier.width(180.dp), screen = screen, id = item.id) {
        Column {
            Artwork(media(item.posterUrl), "${item.title} poster", Modifier.fillMaxWidth())
            Text(item.title, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium, maxLines = 1)
        }
    }
}
