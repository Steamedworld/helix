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
    LaunchedEffect(Unit) { svc.launchDwell(); if (nav.current is PhoneRoute.Launch) nav.top(PhoneRoute.Connect) }
    Column(Modifier.fillMaxSize().background(Cos.Bg).clickable { nav.top(PhoneRoute.Connect) }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(26.dp, Alignment.CenterVertically)) {
        ThreadMark(2f)
        Wordmark(20)
    }
}

@Composable
private fun EntryPage(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize().background(Cos.Bg).statusBarsPaddingCompat().padding(horizontal = 24.dp).padding(top = 66.dp, bottom = 28.dp).navigationBarsPadding(), content = content)

@Composable fun Modifier.statusBarsPaddingCompat(): Modifier = this.then(Modifier.padding(top = LocalTopInset.current))

@Composable
private fun Field(value: String, onChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier, mono: Boolean = false, password: Boolean = false, error: Boolean = false) {
    Box(modifier.fillMaxWidth().height(50.dp).background(Cos.Fill, RoundedCornerShape(2.dp)).border(1.dp, if (error) Cos.Bad else Cos.Line, RoundedCornerShape(2.dp)).padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) {
        if (value.isEmpty()) CosText(placeholder, CosType.body(15, Cos.Dim))
        BasicTextField(value, onChange, singleLine = true, textStyle = CosType.body(15, Cos.Text, FontWeight.Medium), cursorBrush = SolidColor(Cos.Accent),
            visualTransformation = if (password) androidx.compose.ui.text.input.PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
    }
}

@Composable
fun ConnectScreen() {
    val nav = LocalNav.current
    var addr by remember { mutableStateOf("") }
    var err by remember { mutableStateOf<String?>(null) }
    EntryPage {
        ThreadMark(.9f)
        CosText("Find your Home", CosType.title(36), Modifier.padding(top = 28.dp))
        CosText("Helix plays from a Home you or someone you know runs. Nothing is stored anywhere else.", CosType.body(15, Cos.Muted), Modifier.padding(top = 12.dp))
        Label("On this network", Modifier.padding(top = 28.dp, bottom = 8.dp))
        Row(Modifier.fillMaxWidth().height(64.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).clickable { nav.push(PhoneRoute.SignIn) }.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(8.dp).background(Cos.Ok, CircleShape))
            Column(Modifier.weight(1f)) { CosText("Alder Row", CosType.body(15, Cos.Text, FontWeight.SemiBold)); CosText("alder-row.local", CosType.mono) }
            Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Muted)
        }
        Label("Or enter its address", Modifier.padding(top = 24.dp, bottom = 8.dp))
        Field(addr, { addr = it; err = null }, "https://home.example", error = err != null)
        err?.let { CosText(it, CosType.body(13, Cos.Bad), Modifier.padding(top = 8.dp)) }
        Spacer(Modifier.weight(1f))
        Key("Connect", {
            val a = addr.trim()
            err = when {
                a.isEmpty() -> "Enter the address your Home’s owner gave you."
                !a.startsWith("https://", true) -> "Helix won’t send a password over an unprotected connection. Start the address with https://"
                !a.contains("alder-row") -> "Nothing answered at that address. Check it, and that the Home is switched on."
                else -> null
            }
            if (err == null) nav.push(PhoneRoute.SignIn)
        }, Modifier.fillMaxWidth(), KeyVariant.Primary, 54.dp, textSize = 16)
        CosText("Demonstration: only alder-row addresses succeed.", CosType.body(11, Cos.Dim), Modifier.padding(top = 10.dp).align(Alignment.CenterHorizontally))
    }
}

@Composable
fun SignInScreen() {
    val nav = LocalNav.current
    var user by remember { mutableStateOf("") }; var pass by remember { mutableStateOf("") }
    EntryPage {
        ThreadMark(.9f)
        CosText("Sign in", CosType.title(36), Modifier.padding(top = 28.dp))
        Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) { Box(Modifier.size(6.dp).background(Cos.Ok, CircleShape)); CosText("Alder Row · protected connection", CosType.body(13, Cos.Muted)) }
        Label("Name", Modifier.padding(top = 28.dp, bottom = 8.dp)); Field(user, { user = it }, "Ines")
        Label("Password", Modifier.padding(top = 18.dp, bottom = 8.dp)); Field(pass, { pass = it }, "Password", password = true)
        Spacer(Modifier.weight(1f))
        Key("Sign in", { nav.push(PhoneRoute.Members) }, Modifier.fillMaxWidth(), KeyVariant.Primary, 54.dp, textSize = 16)
        Key("Use a different Home", { nav.back() }, Modifier.fillMaxWidth().padding(top = 4.dp), KeyVariant.Text, 48.dp)
        CosText("Demonstration sign-in: any entry continues. No account is contacted.", CosType.body(11, Cos.Dim), Modifier.padding(top = 6.dp).align(Alignment.CenterHorizontally))
    }
}

@Composable
fun MembersScreen() {
    val nav = LocalNav.current; val s = LocalSource.current
    EntryPage {
        ThreadMark(.9f)
        CosText("Who’s watching?", CosType.title(36), Modifier.padding(top = 28.dp))
        CosText("Each member keeps their own place and downloads.", CosType.body(15, Cos.Muted), Modifier.padding(top = 10.dp, bottom = 24.dp))
        s.members().forEachIndexed { i, m ->
            Row(Modifier.fillMaxWidth().padding(bottom = 10.dp).height(68.dp).background(Cos.Panel, RoundedCornerShape(3.dp)).border(1.dp, Cos.Line, RoundedCornerShape(3.dp)).clickable { nav.top(PhoneRoute.Ambient) }.padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(Modifier.size(40.dp).background(tint(listOf(215f, 30f, 140f)[i % 3], .3f), CircleShape), contentAlignment = Alignment.Center) { CosText(m.name.take(1), CosType.body(16, Cos.Text, FontWeight.SemiBold)) }
                Column(Modifier.weight(1f)) { CosText(m.name, CosType.body(16, Cos.Text, FontWeight.SemiBold)); CosText(m.role, CosType.body(12, Cos.Muted)) }
                Glyph(Icons.Outlined.ChevronRight, 20.dp, Cos.Muted)
            }
        }
    }
}
