package app.helix.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import app.helix.android.HelixTheme
import app.helix.design.FormFactor

class TvActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { HelixTheme(FormFactor.Television) { TvRoot() } }
    }
}
