package com.ivy.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ivy.data.sync.SyncEngine
import com.ivy.design.l0_system.UI
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface SyncEntryPoint {
    fun syncEngine(): SyncEngine
}

/** Sign in to the sync server, see status, and push everything on first use. */
@Composable
internal fun CloudSyncSection() {
    val context = LocalContext.current
    val engine = remember {
        EntryPointAccessors.fromApplication(context.applicationContext, SyncEntryPoint::class.java)
            .syncEngine()
    }
    val status by engine.status.collectAsState()
    val scope = rememberCoroutineScope()

    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    fun run(block: suspend () -> Unit) {
        scope.launch {
            busy = true
            message = null
            try {
                block()
            } catch (e: Exception) {
                message = e.message ?: "Something went wrong"
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(UI.colors.medium)
            .padding(16.dp)
    ) {
        if (status.email == null) {
            Label("Sign in to sync with the web app")
            Spacer(Modifier.height(12.dp))
            Field(email, { email = it }, "Email", KeyboardType.Email)
            Spacer(Modifier.height(8.dp))
            Field(password, { password = it }, "Password", KeyboardType.Password, hidden = true)
            Spacer(Modifier.height(12.dp))
            Row {
                Action("Sign in", enabled = !busy && email.isNotBlank() && password.isNotBlank()) {
                    run { engine.signIn(email, password) }
                }
                Spacer(Modifier.padding(horizontal = 6.dp))
                Action("Create account", enabled = !busy && email.isNotBlank() && password.length >= 8) {
                    run { engine.signUp(email, password) }
                }
            }
        } else {
            Label("Signed in as ${status.email}")
            Spacer(Modifier.height(6.dp))
            Text(
                text = when {
                    status.syncing -> "Syncing..."
                    status.error != null -> "Error: ${status.error}"
                    status.lastSyncMs != null ->
                        "Up to date, last sync " + DateFormat.getTimeInstance(DateFormat.SHORT)
                            .format(Date(status.lastSyncMs!!))
                    else -> "Waiting for first sync"
                } + if (status.connected) " · live" else " · offline",
                color = UI.colors.gray,
                fontSize = 13.sp
            )
            if (status.pending > 0) {
                Text("${status.pending} changes waiting to upload", color = UI.colors.gray, fontSize = 13.sp)
            }
            Spacer(Modifier.height(12.dp))
            Row {
                Action("Sync now", enabled = !busy) { engine.requestSync() }
                Spacer(Modifier.padding(horizontal = 6.dp))
                Action("Upload all local data", enabled = !busy) { run { engine.uploadEverything() } }
            }
            Spacer(Modifier.height(8.dp))
            Action("Sign out", enabled = !busy) { engine.signOut() }
        }
        message?.let {
            Spacer(Modifier.height(8.dp))
            Text(it, color = UI.colors.red, fontSize = 13.sp)
        }
    }
}

@Composable
private fun Label(text: String) {
    Text(text, color = UI.colors.pureInverse, fontWeight = FontWeight.Bold, fontSize = 15.sp)
}

@Composable
private fun Field(
    value: String,
    onChange: (String) -> Unit,
    hint: String,
    keyboard: KeyboardType,
    hidden: Boolean = false,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .border(1.dp, UI.colors.gray, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp)
    ) {
        if (value.isEmpty()) Text(hint, color = UI.colors.gray, fontSize = 15.sp)
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = androidx.compose.ui.text.TextStyle(
                color = UI.colors.pureInverse,
                fontSize = 15.sp
            ),
            cursorBrush = SolidColor(UI.colors.pureInverse),
            keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            visualTransformation = if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
            modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
private fun Action(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Row(
        Modifier
            .clip(RoundedCornerShape(12.dp))
            .background(if (enabled) UI.colors.pureInverse else UI.colors.gray)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text, color = UI.colors.pure, fontSize = 14.sp, fontWeight = FontWeight.Bold)
    }
}
