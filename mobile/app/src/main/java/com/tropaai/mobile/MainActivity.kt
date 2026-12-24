package com.tropaai.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.tropaai.mobile.data.SecureStore
import com.tropaai.mobile.data.TropaApiClient
import com.tropaai.mobile.ui.screens.AuthScreen
import com.tropaai.mobile.ui.screens.MainAppScaffold
import com.tropaai.mobile.ui.screens.SplashScreenView
import com.tropaai.mobile.ui.screens.TermsAcceptanceScreen
import com.tropaai.mobile.ui.theme.TropaTheme
import com.tropaai.mobile.work.DeviceSyncWorker
import java.util.concurrent.TimeUnit

private enum class AppStage { SPLASH, AUTH, TERMS, MAIN }

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val store = SecureStore(applicationContext)
        val api = TropaApiClient(store)
        val firebaseConfigured = runCatching { FirebaseApp.getApps(this).isNotEmpty() }.getOrDefault(false)

        // Schedule deferrable background sync respecting Android Doze mode
        runCatching {
            val req = PeriodicWorkRequestBuilder<DeviceSyncWorker>(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(applicationContext).enqueueUniquePeriodicWork(
                "tropa_device_sync",
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }

        setContent {
            TropaTheme {
                var stage by remember { mutableStateOf(AppStage.SPLASH) }
                var accountId by remember { mutableStateOf("") }
                var email by remember { mutableStateOf(store.accountEmail.orEmpty()) }

                fun resolveStageAfterAuth(uid: String, userEmail: String) {
                    accountId = uid
                    email = userEmail
                    store.accountEmail = userEmail
                    stage = if (store.acceptedTermsVersion == BuildConfig.TROPA_TERMS_VERSION) {
                        AppStage.MAIN
                    } else {
                        AppStage.TERMS
                    }
                }

                fun performLogout() {
                    if (firebaseConfigured) {
                        runCatching { FirebaseAuth.getInstance().signOut() }
                    }
                    store.clearAll()
                    accountId = ""
                    email = ""
                    stage = AppStage.AUTH
                }

                when (stage) {
                    AppStage.SPLASH -> SplashScreenView {
                        val existingUser = if (firebaseConfigured) {
                            runCatching { FirebaseAuth.getInstance().currentUser }.getOrNull()
                        } else null

                        if (existingUser != null) {
                            resolveStageAfterAuth(existingUser.uid, existingUser.email.orEmpty())
                        } else {
                            stage = AppStage.AUTH
                        }
                    }

                    AppStage.AUTH -> AuthScreen(
                        firebaseConfigured = firebaseConfigured,
                        onAuthenticated = { uid, userEmail ->
                            resolveStageAfterAuth(uid, userEmail)
                        }
                    )

                    AppStage.TERMS -> TermsAcceptanceScreen(
                        accountId = accountId,
                        email = email,
                        api = api,
                        onAccepted = { stage = AppStage.MAIN },
                        onLogout = { performLogout() }
                    )

                    AppStage.MAIN -> MainAppScaffold(
                        accountId = accountId,
                        email = email,
                        store = store,
                        api = api,
                        onLogout = { performLogout() }
                    )
                }
            }
        }
    }
}
