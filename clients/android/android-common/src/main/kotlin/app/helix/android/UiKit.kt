package app.helix.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.helix.data.ItemCard
import app.helix.design.*
import coil.compose.AsyncImage

/** Poster with a stable-size placeholder: a failed or slow image never changes the layout. */
@Composable
fun Artwork(url: String?, description: String?, modifier: Modifier = Modifier, aspect: Float = HelixArtwork.PosterAspect) {
    Box(modifier.aspectRatio(aspect).clip(RoundedCornerShape(HelixRadius.R2.dp)).background(HelixPalette.Bg3)) {
        if (url != null) AsyncImage(model = url, contentDescription = description, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
    }
}

@Composable
fun PosterCard(item: ItemCard, mediaUrl: (String?) -> String?, onClick: () -> Unit, modifier: Modifier = Modifier, width: Dp = 120.dp) {
    Column(modifier.width(width).clip(RoundedCornerShape(HelixRadius.R2.dp)).clickable(onClickLabel = "Open ${item.title}", onClick = onClick)
        .semantics(mergeDescendants = true) { contentDescription = cardDescription(item) }) {
        Box {
            Artwork(mediaUrl(item.posterUrl), null, Modifier.fillMaxWidth())
            val p = item.progress
            if (p != null && !p.completed && (p.durationSeconds ?: 0.0) > 0) {
                LinearProgressIndicator(progress = { (p.positionSeconds / p.durationSeconds!!).toFloat().coerceIn(0f, 1f) },
                    modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(4.dp), color = HelixPalette.Accent, trackColor = HelixPalette.Bg4)
            }
        }
        Spacer(Modifier.height(HelixSpacing.S2.dp))
        Text(item.title, style = MaterialTheme.typography.labelLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(listOfNotNull(item.year?.toString(), item.episodeLabel()).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = HelixPalette.Ink3, maxLines = 1)
    }
}

fun ItemCard.episodeLabel(): String? = if (kind == "episode" && seasonNumber != null && episodeNumber != null) "S$seasonNumber·E$episodeNumber" else null
fun cardDescription(i: ItemCard) = buildString {
    append(i.title); i.year?.let { append(", $it") }; i.episodeLabel()?.let { append(", $it") }
    i.progress?.takeIf { !it.completed && it.positionSeconds > 0 }?.let { append(", in progress") }
    if (!i.available) append(", unavailable")
}

@Composable
fun LoadingView(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize().semantics { contentDescription = "Loading" }, Alignment.Center) { CircularProgressIndicator(color = HelixPalette.Accent) }
}

@Composable
fun MessageView(title: String, body: String? = null, actionLabel: String? = null, onAction: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize().padding(HelixSpacing.S6.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.headlineMedium)
        if (body != null) { Spacer(Modifier.height(HelixSpacing.S2.dp)); Text(body, style = MaterialTheme.typography.bodyMedium, color = HelixPalette.Ink3) }
        if (actionLabel != null && onAction != null) { Spacer(Modifier.height(HelixSpacing.S5.dp)); Button(onClick = onAction, modifier = Modifier.heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text(actionLabel) } }
    }
}

@Composable
fun <T> LoadContent(load: Load<T>, onRetry: () -> Unit, onSessionEnded: () -> Unit = {}, content: @Composable (T) -> Unit) {
    when (load) {
        Load.Loading -> LoadingView()
        is Load.Ready -> content(load.value)
        is Load.Failed -> if (load.sessionEnded) MessageView("Signed out", load.message, "Sign in", onSessionEnded)
        else MessageView(if (load.offline) "Can't reach your Home" else "Something went wrong", if (load.offline) "Check your connection and try again." else load.message, "Try again", onRetry)
    }
}

fun formatTime(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0); val h = s / 3600; val m = (s % 3600) / 60; val sec = s % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
}
