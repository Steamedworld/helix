package app.helix.tv

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.helix.android.*
import app.helix.design.HelixSpacing

@Composable
fun TvConnect(vm: AppViewModel) {
    val busy by vm.busy.collectAsState(); val error by vm.error.collectAsState()
    var address by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(HelixSpacing.S10.dp), verticalArrangement = Arrangement.Center) {
        Text("Helix", style = MaterialTheme.typography.displayLarge)
        Text("Enter the address of your Home. A secure (https) connection is required.", style = MaterialTheme.typography.bodyLarge, color = HelixPalette.Ink2)
        Spacer(Modifier.height(HelixSpacing.S6.dp))
        OutlinedTextField(address, { address = it; vm.clearError() }, label = { Text("Home address") }, singleLine = true, isError = error != null,
            supportingText = { Text(error ?: "For example home.example.com") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.width(560.dp))
        Spacer(Modifier.height(HelixSpacing.S4.dp))
        TvButton(if (busy) "Connecting…" else "Connect", { if (!busy && address.isNotBlank()) vm.connect(address) }, primary = true)
    }
}

@Composable
fun TvSignIn(vm: AppViewModel, s: AppState.NeedsSignIn) {
    val pairing by vm.pairing.collectAsState()
    var password by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(password) { if (!password && pairing == PairingUi.Idle) vm.startPairing() }
    DisposableEffect(Unit) { onDispose { vm.cancelPairing() } }
    if (password) { TvPasswordSignIn(vm, s) { password = false; vm.cancelPairing() }; return }
    Row(Modifier.fillMaxSize().padding(HelixSpacing.S10.dp), horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
            Text("Sign in on your phone", style = MaterialTheme.typography.displayLarge)
            Text(s.notice ?: "Open Helix on the web or your phone, go to Settings → Add a TV, and enter this code.", style = MaterialTheme.typography.bodyLarge, color = HelixPalette.Ink2)
            Text("Connected to ${s.homeUrl.removeSuffix("/")}", style = MaterialTheme.typography.bodyMedium, color = HelixPalette.Ink3)
        }
        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(HelixSpacing.S4.dp)) {
            when (val p = pairing) {
                PairingUi.Idle, PairingUi.Starting -> CircularProgressIndicator()
                is PairingUi.Showing -> Text(p.code, style = MaterialTheme.typography.displayLarge, color = HelixPalette.Accent, letterSpacing = androidx.compose.ui.unit.TextUnit(6f, androidx.compose.ui.unit.TextUnitType.Sp))
                is PairingUi.Ended -> { Text(p.message, color = HelixPalette.Warn, style = MaterialTheme.typography.titleMedium); TvButton("Get a new code", { vm.startPairing() }, initialFocus = true, primary = true) }
            }
            TvButton("Use a password instead", { password = true; vm.cancelPairing() })
        }
    }
}


@Composable
private fun TvPasswordSignIn(vm: AppViewModel, s: AppState.NeedsSignIn, back: () -> Unit) {
    val busy by vm.busy.collectAsState(); val error by vm.error.collectAsState()
    var user by rememberSaveable { mutableStateOf("") }; var pw by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(HelixSpacing.S10.dp), verticalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp), horizontalAlignment = Alignment.Start) {
        Text("Sign in", style = MaterialTheme.typography.displayLarge)
        OutlinedTextField(user, { user = it; vm.clearError() }, label = { Text("Username") }, singleLine = true, modifier = Modifier.width(480.dp))
        OutlinedTextField(pw, { pw = it; vm.clearError() }, label = { Text("Password") }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), isError = error != null, supportingText = { error?.let { Text(it) } }, modifier = Modifier.width(480.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(HelixSpacing.S3.dp)) {
            TvButton(if (busy) "Signing in…" else "Sign in", { if (!busy && user.isNotBlank() && pw.isNotEmpty()) vm.signIn(user, pw) }, primary = true)
            TvButton("Back", back)
        }
    }
}
