package com.ivy.settings

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.core.app.NotificationManagerCompat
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

    // Notifications for entries added by email (Android 13+ needs the user's permission).
    var notificationsOn by remember { mutableStateOf(NotificationManagerCompat.from(context).areNotificationsEnabled()) }
    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        notificationsOn = NotificationManagerCompat.from(context).areNotificationsEnabled()
    }
    fun askForNotifications() {
        if (Build.VERSION.SDK_INT >= 33) notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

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
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Action("Sign in", Modifier.weight(1f), enabled = !busy && email.isNotBlank() && password.isNotBlank()) {
                    run { engine.signIn(email, password); askForNotifications() }
                }
                Action("Create account", Modifier.weight(1f), enabled = !busy && email.isNotBlank() && password.length >= 8) {
                    run { engine.signUp(email, password); askForNotifications() }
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
                        "Up to date · " + DateFormat.getTimeInstance(DateFormat.SHORT)
                            .format(Date(status.lastSyncMs!!))
                    else -> "Waiting for first sync"
                } + if (status.connected) " · syncing automatically" else " · offline, will retry",
                color = UI.colors.gray,
                fontSize = 13.sp
            )
            if (status.pending > 0) {
                Text("${status.pending} changes waiting to upload", color = UI.colors.gray, fontSize = 13.sp)
            }
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Action("Sync now", Modifier.weight(1f), enabled = !busy) { engine.requestSync() }
                Action("Upload all", Modifier.weight(1f), enabled = !busy) { run { engine.uploadEverything() } }
                Action("Sign out", Modifier.weight(1f), enabled = !busy, secondary = true) { engine.signOut() }
            }
            if (!notificationsOn) {
                Spacer(Modifier.height(8.dp))
                Action("Allow notifications for new entries", Modifier.fillMaxWidth(), enabled = true) { askForNotifications() }
            }
            val power = context.getSystemService(android.content.Context.POWER_SERVICE) as android.os.PowerManager
            val unrestricted = power.isIgnoringBatteryOptimizations(context.packageName)
            if (!unrestricted) {
                Spacer(Modifier.height(8.dp))
                Action("Allow background activity (instant entries)", Modifier.fillMaxWidth(), enabled = true) {
                    runCatching {
                        context.startActivity(
                            android.content.Intent(
                                android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                android.net.Uri.parse("package:${context.packageName}")
                            )
                        )
                    }
                }
            }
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
    Box(
        Modifier
            .fillMaxWidth()
            .height(48.dp)
            .clip(RoundedCornerShape(12.dp))
            .border(1.dp, UI.colors.gray, RoundedCornerShape(12.dp))
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.CenterStart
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
private fun Action(
    text: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    secondary: Boolean = false,
    onClick: () -> Unit,
) {
    Box(
        modifier
            .height(42.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(
                when {
                    !enabled -> UI.colors.gray
                    secondary -> UI.colors.pure
                    else -> UI.colors.pureInverse
                }
            )
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text,
            color = if (secondary && enabled) UI.colors.red else UI.colors.pure,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1
        )
    }
}
