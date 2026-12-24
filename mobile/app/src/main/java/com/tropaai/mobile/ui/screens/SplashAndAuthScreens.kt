package com.tropaai.mobile.ui.screens

import android.content.Context
import android.net.Uri
import android.util.Patterns
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountCircle
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.OpenInBrowser
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import com.tropaai.mobile.BuildConfig
import com.tropaai.mobile.data.TropaApiClient
import com.tropaai.mobile.ui.components.TropaOrb
import com.tropaai.mobile.ui.theme.TropaAmber
import com.tropaai.mobile.ui.theme.TropaBlack
import com.tropaai.mobile.ui.theme.TropaGreen
import com.tropaai.mobile.ui.theme.TropaMuted
import com.tropaai.mobile.ui.theme.TropaRed
import com.tropaai.mobile.ui.theme.TropaSurface
import com.tropaai.mobile.ui.theme.TropaSurfaceBorder
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun SplashScreenView(onFinished: () -> Unit) {
    LaunchedEffect(Unit) {
        delay(950)
        onFinished()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(TropaBlack),
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            TropaOrb(size = 132.dp, active = true)
            Spacer(modifier = Modifier.height(22.dp))
            Text(
                text = "TROPA AI",
                color = Color.White,
                fontSize = 28.sp,
                fontWeight = FontWeight.Black,
                letterSpacing = 4.sp
            )
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = "MOBILE • ANDROID",
                color = TropaRed,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 3.sp
            )
        }
    }
}

private fun openOfficialSiteTab(context: Context) {
    runCatching {
        val intent = CustomTabsIntent.Builder().setShowTitle(true).build()
        intent.launchUrl(context, Uri.parse(BuildConfig.TROPA_SITE_URL))
    }
}

@Composable
fun AuthScreen(
    firebaseConfigured: Boolean,
    onAuthenticated: (accountId: String, email: String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val scroll = rememberScrollState()

    var isSignup by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var infoMsg by remember { mutableStateOf<String?>(null) }

    val auth: FirebaseAuth? = remember(firebaseConfigured) {
        if (firebaseConfigured) runCatching { FirebaseAuth.getInstance() }.getOrNull() else null
    }

    fun handleEmailAuth() {
        val cleanEmail = email.trim()
        if (!Patterns.EMAIL_ADDRESS.matcher(cleanEmail).matches()) {
            errorMsg = "Informe um e-mail válido."
            return
        }
        if (password.length < 6) {
            errorMsg = "A senha deve ter pelo menos 6 caracteres."
            return
        }
        if (auth == null) {
            errorMsg = "Firebase não configurado neste build. Adicione google-services.json ao projeto ou aos Secrets do GitHub Actions."
            return
        }

        busy = true
        errorMsg = null
        infoMsg = null
        val task = if (isSignup) {
            auth.createUserWithEmailAndPassword(cleanEmail, password)
        } else {
            auth.signInWithEmailAndPassword(cleanEmail, password)
        }
        task.addOnCompleteListener { res ->
            busy = false
            if (res.isSuccessful) {
                val user = auth.currentUser
                if (user != null) {
                    onAuthenticated(user.uid, user.email ?: cleanEmail)
                }
            } else {
                errorMsg = res.exception?.localizedMessage ?: "Falha na autenticação. Verifique seus dados."
            }
        }
    }

    fun handleForgotPassword() {
        val cleanEmail = email.trim()
        if (!Patterns.EMAIL_ADDRESS.matcher(cleanEmail).matches()) {
            errorMsg = "Digite seu e-mail acima para receber o link de redefinição."
            return
        }
        if (auth == null) {
            errorMsg = "Firebase não configurado neste build. Use a recuperação pelo site oficial."
            return
        }
        busy = true
        errorMsg = null
        infoMsg = null
        auth.sendPasswordResetEmail(cleanEmail).addOnCompleteListener { res ->
            busy = false
            if (res.isSuccessful) {
                infoMsg = "E-mail de redefinição enviado para $cleanEmail."
            } else {
                errorMsg = res.exception?.localizedMessage ?: "Não foi possível enviar o e-mail de redefinição."
            }
        }
    }

    fun handleGoogleSignIn() {
        if (auth == null) {
            errorMsg = "Configure google-services.json e o SHA-256 no Firebase Console para ativar o Login com Google."
            return
        }
        val webClientId = BuildConfig.GOOGLE_WEB_CLIENT_ID
        if (webClientId.isBlank()) {
            errorMsg = "TROPA_GOOGLE_WEB_CLIENT_ID não configurado neste build."
            return
        }
        busy = true
        errorMsg = null
        infoMsg = null
        scope.launch {
            runCatching {
                val cm = CredentialManager.create(context)
                val option = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(webClientId)
                    .setAutoSelectEnabled(false)
                    .build()
                val req = GetCredentialRequest.Builder()
                    .addCredentialOption(option)
                    .build()
                val response = cm.getCredential(context, req)
                val cred = response.credential
                if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                    val googleCred = GoogleIdTokenCredential.createFrom(cred.data)
                    val firebaseCred = GoogleAuthProvider.getCredential(googleCred.idToken, null)
                    auth.signInWithCredential(firebaseCred).addOnCompleteListener { task ->
                        busy = false
                        if (task.isSuccessful) {
                            val user = auth.currentUser
                            if (user != null) {
                                onAuthenticated(user.uid, user.email.orEmpty())
                            }
                        } else {
                            errorMsg = task.exception?.localizedMessage ?: "Falha ao concluir login com Google."
                        }
                    }
                } else {
                    busy = false
                    errorMsg = "Credencial Google incompatível."
                }
            }.onFailure { err ->
                busy = false
                if (err !is GetCredentialCancellationException) {
                    errorMsg = err.localizedMessage ?: "Login com Google cancelado ou indisponível."
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(TropaBlack)
            .verticalScroll(scroll)
            .padding(horizontal = 24.dp, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        TropaOrb(size = 86.dp, active = busy)
        Spacer(modifier = Modifier.height(14.dp))
        Text(
            text = "TROPA AI",
            color = Color.White,
            fontSize = 26.sp,
            fontWeight = FontWeight.Black,
            letterSpacing = 3.sp
        )
        Text(
            text = if (isSignup) "Crie sua conta do ecossistema TROPA" else "Entre com a mesma conta do Desktop",
            color = TropaMuted,
            fontSize = 13.sp,
            modifier = Modifier.padding(top = 4.dp)
        )

        Spacer(modifier = Modifier.height(22.dp))

        if (!firebaseConfigured) {
            Surface(
                color = Color(0xFF291A06),
                border = BorderStroke(1.dp, TropaAmber.copy(alpha = 0.5f)),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Icon(Icons.Rounded.Warning, contentDescription = null, tint = TropaAmber, modifier = Modifier.size(18.dp))
                    Text(
                        text = "Build sem google-services.json: adicione o Secret ANDROID_GOOGLE_SERVICES_JSON_BASE64 no GitHub Actions para ativar Firebase Auth real e Login com Google.",
                        color = Color(0xFFFDE68A),
                        fontSize = 12.sp,
                        lineHeight = 16.sp
                    )
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
        }

        Surface(
            color = TropaSurface,
            border = BorderStroke(1.dp, TropaSurfaceBorder),
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(modifier = Modifier.padding(18.dp)) {
                val fieldColors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = TropaRed,
                    unfocusedBorderColor = TropaSurfaceBorder,
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedLabelColor = TropaRed,
                    unfocusedLabelColor = TropaMuted,
                    cursorColor = TropaRed,
                )

                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it; errorMsg = null },
                    label = { Text("E-mail") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(modifier = Modifier.height(12.dp))
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it; errorMsg = null },
                    label = { Text("Senha") },
                    singleLine = true,
                    visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    trailingIcon = {
                        IconButton(onClick = { showPassword = !showPassword }) {
                            Icon(
                                imageVector = if (showPassword) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                                contentDescription = "Alternar senha",
                                tint = TropaMuted
                            )
                        }
                    },
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth()
                )

                if (!isSignup) {
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                        TextButton(onClick = { handleForgotPassword() }, enabled = !busy) {
                            Text("Esqueceu sua senha?", color = TropaMuted, fontSize = 12.sp)
                        }
                    }
                } else {
                    Spacer(modifier = Modifier.height(12.dp))
                }

                if (errorMsg != null) {
                    Text(
                        text = errorMsg!!,
                        color = Color(0xFFFDA4AF),
                        fontSize = 12.sp,
                        modifier = Modifier.padding(bottom = 10.dp)
                    )
                }
                if (infoMsg != null) {
                    Text(
                        text = infoMsg!!,
                        color = TropaGreen,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(bottom = 10.dp)
                    )
                }

                Button(
                    onClick = { handleEmailAuth() },
                    enabled = !busy,
                    colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                ) {
                    if (busy) {
                        CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                    } else {
                        Text(if (isSignup) "Criar conta" else "Entrar", fontWeight = FontWeight.Bold)
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    HorizontalDivider(modifier = Modifier.weight(1f), color = TropaSurfaceBorder)
                    Text("ou", color = TropaMuted, fontSize = 11.sp)
                    HorizontalDivider(modifier = Modifier.weight(1f), color = TropaSurfaceBorder)
                }
                Spacer(modifier = Modifier.height(12.dp))

                OutlinedButton(
                    onClick = { handleGoogleSignIn() },
                    enabled = !busy,
                    border = BorderStroke(1.dp, TropaSurfaceBorder),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp)
                ) {
                    Icon(Icons.Rounded.AccountCircle, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Continuar com Google", color = Color.White, fontWeight = FontWeight.SemiBold)
                }

                Spacer(modifier = Modifier.height(8.dp))
                TextButton(
                    onClick = { isSignup = !isSignup; errorMsg = null; infoMsg = null },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        if (isSignup) "Já tenho conta • Entrar" else "Ainda não tem conta? Criar agora",
                        color = TropaRed,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(16.dp))
        OutlinedButton(
            onClick = { openOfficialSiteTab(context) },
            border = BorderStroke(1.dp, TropaSurfaceBorder),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Icon(Icons.Rounded.OpenInBrowser, contentDescription = null, tint = TropaMuted, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Acessar recuperação de conta pelo site", color = TropaMuted, fontSize = 12.sp)
        }
    }
}

@Composable
fun TermsAcceptanceScreen(
    accountId: String,
    email: String,
    api: TropaApiClient,
    onAccepted: () -> Unit,
    onLogout: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var checked by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(TropaBlack)
            .padding(horizontal = 20.dp, vertical = 28.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Icon(Icons.Rounded.Security, contentDescription = null, tint = TropaRed, modifier = Modifier.size(26.dp))
            Column {
                Text("Termos de Uso e Privacidade", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text("Versão ${BuildConfig.TROPA_TERMS_VERSION}", color = TropaMuted, fontSize = 11.sp)
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        Surface(
            color = TropaSurface,
            border = BorderStroke(1.dp, TropaSurfaceBorder),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                TermItem(
                    "1. Integração segura entre Android e PC",
                    "O pareamento exige código temporário de 8 dígitos de uso único e confirmação explícita no computador Windows. Nenhum controle remoto ocorre sem sua aprovação."
                )
                TermItem(
                    "2. Permissões mínimas e transparentes",
                    "Este aplicativo solicita apenas Internet, Microfone (para comandos de voz), Notificações, Alarmes locais e Vibração. Não acessamos contatos, SMS ou localização."
                )
                TermItem(
                    "3. Captura de tela remota sob demanda",
                    "A visualização da tela do PC só é permitida quando você ativa explicitamente a opção 'Permitir captura remota' no TROPA AI Desktop."
                )
                TermItem(
                    "4. Criptografia e revogação",
                    "Tokens de sessão são salvos com criptografia no Android Keystore e podem ser revogados a qualquer momento no celular ou no computador."
                )
                TermItem(
                    "5. Alarmes locais vs. Alarmes do PC",
                    "Alarmes locais do celular usam o AlarmManager nativo do Android. Alarmes do PC dependem de o computador estar ligado com o TROPA Desktop ativo."
                )
            }
        }

        Spacer(modifier = Modifier.height(14.dp))

        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Checkbox(
                checked = checked,
                onCheckedChange = { checked = it; errorMsg = null },
                colors = CheckboxDefaults.colors(checkedColor = TropaRed, uncheckedColor = TropaMuted)
            )
            Text(
                text = "Li e aceito os Termos de Uso e a Política de Privacidade do TROPA AI.",
                color = Color.White,
                fontSize = 12.sp,
                modifier = Modifier.padding(start = 4.dp)
            )
        }

        if (errorMsg != null) {
            Text(errorMsg!!, color = Color(0xFFFDA4AF), fontSize = 12.sp, modifier = Modifier.padding(vertical = 6.dp))
        }

        Spacer(modifier = Modifier.height(10.dp))

        Button(
            onClick = {
                busy = true
                errorMsg = null
                scope.launch {
                    val res = api.acceptTerms(accountId, email)
                    busy = false
                    res.onSuccess { onAccepted() }
                        .onFailure { errorMsg = it.localizedMessage ?: "Não foi possível registrar o aceite." }
                }
            },
            enabled = checked && !busy,
            colors = ButtonDefaults.buttonColors(containerColor = TropaRed),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
        ) {
            if (busy) {
                CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
            } else {
                Icon(Icons.Rounded.CheckCircle, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Aceitar e continuar", fontWeight = FontWeight.Bold)
            }
        }

        TextButton(
            onClick = onLogout,
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 4.dp)
        ) {
            Text("Sair desta conta", color = TropaMuted, fontSize = 12.sp, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun TermItem(title: String, body: String) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
        Text(body, color = TropaMuted, fontSize = 12.sp, lineHeight = 17.sp)
    }
}
