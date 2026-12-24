package com.tropaai.mobile.auth

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.util.Base64
import java.security.SecureRandom

object AuthHelpers {
    private val EMAIL_REGEX = Regex("^[A-Za-z0-9+_.-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$")

    fun normalizeOfficialSiteUrl(raw: String): String? {
        val cleaned = raw.trim().trimEnd('/')
        if (cleaned.isEmpty()) return null
        if (!cleaned.startsWith("https://")) return null
        return cleaned
    }

    fun resolveGoogleWebClientId(buildConfigOverride: String, generatedResourceValue: String?): String {
        val override = buildConfigOverride.trim()
        if (override.isNotEmpty() && override.endsWith(".apps.googleusercontent.com")) {
            return override
        }
        val fromResources = generatedResourceValue?.trim().orEmpty()
        if (fromResources.isNotEmpty() && fromResources.endsWith(".apps.googleusercontent.com")) {
            return fromResources
        }
        return ""
    }

    fun validateEmail(rawEmail: String): String? {
        val clean = rawEmail.trim()
        if (clean.isEmpty()) return "Informe seu e-mail."
        if (!EMAIL_REGEX.matches(clean)) return "Informe um e-mail válido."
        return null
    }

    fun validateAuthForm(
        rawEmail: String,
        password: String,
        confirmPassword: String?,
        isSignup: Boolean,
    ): String? {
        validateEmail(rawEmail)?.let { return it }
        if (password.isEmpty()) return "Informe sua senha."
        if (password.length < 6) return "A senha deve ter pelo menos 6 caracteres."
        if (isSignup && confirmPassword != null && password != confirmPassword) {
            return "As senhas não coincidem."
        }
        return null
    }

    fun mapFirebaseAuthError(errorCode: String?, fallbackMessage: String?): String {
        return when (errorCode?.uppercase()) {
            "ERROR_INVALID_EMAIL" -> "E-mail inválido. Verifique o endereço digitado."
            "ERROR_WRONG_PASSWORD" -> "Senha incorreta. Tente novamente ou use 'Esqueceu sua senha?'."
            "ERROR_INVALID_CREDENTIAL" -> "E-mail ou senha incorretos. Verifique seus dados e tente novamente."
            "ERROR_USER_NOT_FOUND" -> "Nenhuma conta encontrada com este e-mail."
            "ERROR_USER_DISABLED" -> "Esta conta foi desativada. Entre em contato pelo site oficial."
            "ERROR_EMAIL_ALREADY_IN_USE" -> "Este e-mail já está cadastrado. Faça login ou recupere sua senha."
            "ERROR_WEAK_PASSWORD" -> "Senha muito fraca. Use pelo menos 6 caracteres."
            "ERROR_TOO_MANY_REQUESTS" -> "Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente."
            "ERROR_OPERATION_NOT_ALLOWED" -> "Este método de login não está habilitado no Firebase Console."
            "ERROR_NETWORK_REQUEST_FAILED" -> "Sem conexão com a internet. Verifique sua rede e tente novamente."
            "ERROR_ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL" -> "Este e-mail já está associado a outro método de login."
            "ERROR_CREDENTIAL_ALREADY_IN_USE" -> "Esta credencial já está vinculada a outra conta."
            "ERROR_INVALID_API_KEY" -> "Chave do Firebase inválida neste build. Verifique o google-services.json."
            "ERROR_APP_NOT_AUTHORIZED" -> "Este aplicativo não está autorizado no Firebase (verifique package name e SHA-1/SHA-256)."
            "ERROR_REQUIRES_RECENT_LOGIN" -> "Por segurança, faça login novamente para concluir esta ação."
            else -> fallbackMessage?.takeIf { it.isNotBlank() }
                ?: "Não foi possível concluir a autenticação. Tente novamente."
        }
    }

    fun generateSecureNonce(): String {
        val bytes = ByteArray(24)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    tailrec fun findActivity(context: Context): Activity? = when (context) {
        is Activity -> context
        is ContextWrapper -> findActivity(context.baseContext)
        else -> null
    }

    fun readDefaultWebClientIdResource(context: Context): String? {
        return runCatching {
            val resId = context.resources.getIdentifier(
                "default_web_client_id",
                "string",
                context.packageName
            )
            if (resId != 0) context.getString(resId) else null
        }.getOrNull()
    }
}
