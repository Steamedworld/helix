package app.helix.mobile

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import app.helix.android.*
import app.helix.design.HelixA11y
import app.helix.design.HelixSpacing

@Composable
fun ConnectScreen(vm: AppViewModel) {
    val busy by vm.busy.collectAsState(); val error by vm.error.collectAsState()
    var address by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(HelixSpacing.S6.dp).widthIn(max = 520.dp),
        Arrangement.Center) {
        Text("Helix", style = MaterialTheme.typography.displayLarge)
        Spacer(Modifier.height(HelixSpacing.S2.dp))
        Text("Connect to your Home to watch your own library. Your media stays on your Home.", style = MaterialTheme.typography.bodyLarge, color = HelixPalette.Ink2)
        Spacer(Modifier.height(HelixSpacing.S7.dp))
        OutlinedTextField(address, { address = it; vm.clearError() }, label = { Text("Home address") }, placeholder = { Text("home.example.com") },
            singleLine = true, isError = error != null, supportingText = { Text(error ?: "Use the address you open Helix at on your computer. A secure (https) connection is required.") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go), modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(HelixSpacing.S4.dp))
        Button({ vm.connect(address) }, enabled = !busy && address.isNotBlank(), modifier = Modifier.fillMaxWidth().heightIn(min = HelixA11y.MinTouchTargetDp.dp)) {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = HelixPalette.AccentInk) else Text("Connect")
        }
    }
}

@Composable
fun SignInScreen(vm: AppViewModel, s: AppState.NeedsSignIn) {
    val busy by vm.busy.collectAsState(); val error by vm.error.collectAsState()
    var user by rememberSaveable { mutableStateOf("") }; var pass by remember { mutableStateOf("") }   // password is never saved, not even across rotation
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(HelixSpacing.S6.dp).widthIn(max = 520.dp), Arrangement.Center) {
        Text("Sign in", style = MaterialTheme.typography.displayLarge)
        Text(s.homeUrl.removeSuffix("/"), style = MaterialTheme.typography.bodyMedium, color = HelixPalette.Ink3)
        val n = s.notice; if (n != null) { Spacer(Modifier.height(HelixSpacing.S3.dp)); Text(n, color = HelixPalette.Warn, style = MaterialTheme.typography.bodyMedium) }
        if (s.members.isNotEmpty()) {
            Spacer(Modifier.height(HelixSpacing.S5.dp)); Text("Who's watching?", style = MaterialTheme.typography.titleMedium)
            s.members.forEach { m -> TextButton({ vm.switchMember(m.id) }, Modifier.fillMaxWidth().heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text(m.displayName, Modifier.fillMaxWidth()) } }
            HorizontalDivider(Modifier.padding(vertical = HelixSpacing.S3.dp))
            Text("Add another member", style = MaterialTheme.typography.titleMedium)
        }
        Spacer(Modifier.height(HelixSpacing.S3.dp))
        OutlinedTextField(user, { user = it; vm.clearError() }, label = { Text("Username") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next))
        Spacer(Modifier.height(HelixSpacing.S3.dp))
        OutlinedTextField(pass, { pass = it; vm.clearError() }, label = { Text("Password") }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
            isError = error != null, supportingText = { error?.let { Text(it) } }, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go))
        Spacer(Modifier.height(HelixSpacing.S4.dp))
        Button({ vm.signIn(user, pass); pass = "" }, enabled = !busy && user.isNotBlank() && pass.isNotEmpty(), modifier = Modifier.fillMaxWidth().heightIn(min = HelixA11y.MinTouchTargetDp.dp)) {
            if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = HelixPalette.AccentInk) else Text("Sign in")
        }
        TextButton({ vm.forgetHome() }, Modifier.align(Alignment.CenterHorizontally).heightIn(min = HelixA11y.MinTouchTargetDp.dp)) { Text("Use a different Home") }
    }
}
