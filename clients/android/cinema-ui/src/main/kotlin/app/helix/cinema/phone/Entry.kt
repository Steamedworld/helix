package app.helix.cinema.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.helix.cinema.*
import kotlinx.coroutines.delay

@Composable
fun LaunchScreen() {
    val nav = LocalNav.current
    val svc = LocalCinemaServices.current
    val account = LocalAccount.current
    // With an account the launch screen only waits for the saved session to be restored; the account moves on from it.
    if (account == null) LaunchedEffect(Unit) { svc.launchDwell(); if (nav.current is PhoneRoute.Launch) nav.top(PhoneRoute.Connect) }
    Column(Modifier.fillMaxSize().background(Cos.Bg).then(if (account == null) Modifier.clickable { nav.top(PhoneRoute.Connect) } else Modifier), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(26.dp, Alignment.CenterVertically)) {
        ThreadMark(2f)
        Wordmark(20)
    }
}

@Composable
private fun EntryPage(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize().background(Cos.Bg).statusBarsPaddingCompat().padding(horizontal = 24.dp).padding(top = 66.dp, bottom = 28.dp).navigationBarsPadding().imePadding(), content = content)

@Composable fun Modifier.statusBarsPaddingCompat(): Modifier = this.then(Modifier.padding(top = LocalTopInset.current))

@Composable
internal fun Field(value: String, onChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier, mono: Boolean = false, password: Boolean = false, error: Boolean = false, uri: Boolean = false) {
    Box(modifier.fillMaxWidth().height(50.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, if (error) Cos.Bad else Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) {
        if (value.isEmpty()) CosText(placeholder, CosType.body(15, Cos.Dim))
        BasicTextField(value, onChange, singleLine = true, textStyle = CosType.body(15, Cos.Text, FontWeight.Medium), cursorBrush = SolidColor(Cos.Accent),
            visualTransformation = if (password) androidx.compose.ui.text.input.PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = when { password -> KeyboardType.Password; uri -> KeyboardType.Uri; else -> KeyboardType.Text }, autoCorrectEnabled = false), modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun Footnote(text: String?, modifier: Modifier) { if (text != null) CosText(text, CosType.body(11, Cos.Dim), modifier) }

@Composable
fun ConnectScreen() {
    val nav = LocalNav.current
    val account = LocalAccount.current
    var addr by remember { mutableStateOf("") }
    val err = account?.error
    EntryPage {
        ThreadMark(.9f)
        CosText("Find your Home", CosType.title(36), Modifier.padding(top = 28.dp))
        CosText("Helix plays from a Home you or someone you know runs. Nothing is stored anywhere else.", CosType.body(15, Cos.Muted), Modifier.padding(top = 12.dp))
        val nearby = account?.nearby.orEmpty()
        if (nearby.isNotEmpty()) {
            Label("On this network", Modifier.padding(top = 28.dp, bottom = 8.dp))
            nearby.forEach { h ->
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp).height(64.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).clickable(enabled = account?.busy != true) { account?.connect(h.address) }.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(8.dp).background(Cos.Ok, CircleShape))
                    Column(Modifier.weight(1f)) { CosText(h.name, CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText(h.address, CosType.mono) }
                    Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Muted)
                }
            }
        }
        Label(if (nearby.isEmpty()) "Its address" else "Or enter its address", Modifier.padding(top = 24.dp, bottom = 8.dp))
        Field(addr, { addr = it; account?.clearError() }, "https://home.example", error = err != null, uri = true)
        err?.let { CosText(it, CosType.body(13, Cos.Bad), Modifier.padding(top = 8.dp)) }
        Spacer(Modifier.weight(1f))
        val busy = account?.busy == true
        Key(if (busy) "Connecting…" else "Connect", {
            val a = addr.trim()
            if (account == null) { if (a.isNotEmpty()) nav.push(PhoneRoute.SignIn) } else account.connect(a)
        }, Modifier.fillMaxWidth(), KeyVariant.Primary, 54.dp, textSize = 16, enabled = !busy && addr.isNotBlank())
        Footnote(account?.note("connect"), Modifier.padding(top = 10.dp).align(Alignment.CenterHorizontally))
    }
}

@Composable
fun SignInScreen() {
    val nav = LocalNav.current
    val account = LocalAccount.current
    val home = account?.entry as? EntryState.NeedsSignIn
    var user by remember { mutableStateOf("") }; var pass by remember { mutableStateOf("") }
    val err = account?.error
    val busy = account?.busy == true
    EntryPage {
        ThreadMark(.9f)
        CosText("Sign in", CosType.title(36), Modifier.padding(top = 28.dp))
        if (home != null) Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(6.dp).background(if (home.secure) Cos.Ok else Cos.Attn, CircleShape))
            CosText(home.home + if (home.secure) " · protected connection" else " · local development connection", CosType.body(13, Cos.Muted))
        }
        home?.notice?.let { CosText(it, CosType.body(13, Cos.Attn), Modifier.padding(top = 10.dp)) }
        Label("Name", Modifier.padding(top = 28.dp, bottom = 8.dp)); Field(user, { user = it; account?.clearError() }, "Your name on this Home")
        Label("Password", Modifier.padding(top = 18.dp, bottom = 8.dp)); Field(pass, { pass = it; account?.clearError() }, "Password", password = true, error = err != null)
        err?.let { CosText(it, CosType.body(13, Cos.Bad), Modifier.padding(top = 8.dp)) }
        Spacer(Modifier.weight(1f))
        Key(if (busy) "Signing in…" else "Sign in", { if (account == null) nav.push(PhoneRoute.Members) else account.signIn(user, pass) }, Modifier.fillMaxWidth(), KeyVariant.Primary, 54.dp, textSize = 16, enabled = !busy && (account == null || (user.isNotBlank() && pass.isNotEmpty())))
        if (home != null && home.members.isNotEmpty()) Key("Back to members", { nav.back() || run { nav.top(PhoneRoute.Members); true } }, Modifier.fillMaxWidth().padding(top = 4.dp), KeyVariant.Text, 48.dp)
        else Key("Use a different Home", { if (account == null) nav.back() else account.forgetHome() }, Modifier.fillMaxWidth().padding(top = 4.dp), KeyVariant.Text, 48.dp)
        Footnote(account?.note("signin"), Modifier.padding(top = 6.dp).align(Alignment.CenterHorizontally))
    }
}

@Composable
fun MembersScreen() {
    val nav = LocalNav.current; val account = LocalAccount.current
    val members = (account?.entry as? EntryState.NeedsSignIn)?.members ?: if (account == null) LocalSource.current.members() else emptyList()
    EntryPage {
        ThreadMark(.9f)
        CosText("Who’s watching?", CosType.title(36), Modifier.padding(top = 28.dp))
        CosText("Each member keeps their own place and downloads.", CosType.body(15, Cos.Muted), Modifier.padding(top = 10.dp, bottom = 24.dp))
        members.forEachIndexed { i, m ->
            Row(Modifier.fillMaxWidth().padding(bottom = 10.dp).height(68.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).clickable { if (account == null) nav.top(PhoneRoute.Ambient) else account.switchMember(m.id) }.padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(40.dp).background(tint(listOf(215f, 30f, 140f)[i % 3], .3f), CircleShape), contentAlignment = Alignment.Center) { CosText(m.name.take(1), CosType.body(16, Cos.Text, FontWeight.SemiBold)) }
                Column(Modifier.weight(1f)) { CosText(m.name, CosType.body(16, Cos.Text, FontWeight.SemiBold)); CosText(m.role, CosType.body(12, Cos.Muted)) }
                Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Muted)
            }
        }
        if (account != null) {
            Key("Add someone", { account.clearError(); nav.push(PhoneRoute.SignIn) }, Modifier.fillMaxWidth().padding(top = 6.dp), KeyVariant.Default, 52.dp, textSize = 15)
            Spacer(Modifier.weight(1f))
            Key("Use a different Home", { account.forgetHome() }, Modifier.fillMaxWidth(), KeyVariant.Text, 48.dp)
        }
    }
}

/**
 * Keeps the entry routes in step with the account: restoring shows Launch, no Home shows Connect, a Home without an
 * active member shows the member list (or sign-in when nobody is signed in here yet), and a ready member leaves the entry
 * screens for Home. Routes outside entry are never replaced while a member stays signed in.
 */
@Composable
fun FollowAccount(nav: PhoneNav, account: CinemaAccount) {
    val entry = account.entry
    LaunchedEffect(entry) {
        val inEntry = nav.current.let { it is PhoneRoute.Launch || it is PhoneRoute.Connect || it is PhoneRoute.SignIn || it is PhoneRoute.Members }
        when (entry) {
            EntryState.Starting -> if (nav.current !is PhoneRoute.Launch) nav.top(PhoneRoute.Launch)
            EntryState.NeedsHome -> nav.top(PhoneRoute.Connect)
            is EntryState.NeedsSignIn -> nav.top(if (entry.members.isEmpty()) PhoneRoute.SignIn else PhoneRoute.Members)
            is EntryState.Ready -> if (inEntry) nav.top(PhoneRoute.Ambient)
        }
    }
}
