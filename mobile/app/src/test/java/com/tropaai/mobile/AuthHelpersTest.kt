package com.tropaai.mobile.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthHelpersTest {
    @Test
    fun normalizeOfficialSiteUrlAcceptsHttpsAndStripsTrailingSlash() {
        assertEquals(
            "https://ais-pre-iztdgrl6nqzbgxv5w62b6r-198965435586.us-west2.run.app",
            AuthHelpers.normalizeOfficialSiteUrl("https://ais-pre-iztdgrl6nqzbgxv5w62b6r-198965435586.us-west2.run.app///")
        )
        assertNull(AuthHelpers.normalizeOfficialSiteUrl("http://insecure.example.com"))
        assertNull(AuthHelpers.normalizeOfficialSiteUrl(""))
    }

    @Test
    fun resolveGoogleWebClientIdPrefersOverrideThenGeneratedResource() {
        val override = "123-abc.apps.googleusercontent.com"
        val generated = "456-def.apps.googleusercontent.com"
        assertEquals(override, AuthHelpers.resolveGoogleWebClientId(override, generated))
        assertEquals(generated, AuthHelpers.resolveGoogleWebClientId("", generated))
        assertEquals("", AuthHelpers.resolveGoogleWebClientId("invalid-id", "also-invalid"))
    }

    @Test
    fun validateAuthFormChecksEmailPasswordAndConfirmation() {
        assertNotNull(AuthHelpers.validateAuthForm("", "123456", "123456", true))
        assertNotNull(AuthHelpers.validateAuthForm("invalido", "123456", "123456", true))
        assertNotNull(AuthHelpers.validateAuthForm("user@domain.com", "123", "123", false))
        assertNotNull(AuthHelpers.validateAuthForm("user@domain.com", "123456", "654321", true))
        assertNull(AuthHelpers.validateAuthForm("user@domain.com", "123456", "123456", true))
        assertNull(AuthHelpers.validateAuthForm("user@domain.com", "123456", null, false))
    }

    @Test
    fun mapFirebaseAuthErrorTranslatesKnownCodesToPortuguese() {
        assertTrue(AuthHelpers.mapFirebaseAuthError("ERROR_INVALID_CREDENTIAL", null).contains("E-mail ou senha"))
        assertTrue(AuthHelpers.mapFirebaseAuthError("ERROR_EMAIL_ALREADY_IN_USE", null).contains("já está cadastrado"))
        assertTrue(AuthHelpers.mapFirebaseAuthError("ERROR_OPERATION_NOT_ALLOWED", null).contains("Firebase Console"))
        assertTrue(AuthHelpers.mapFirebaseAuthError("ERROR_APP_NOT_AUTHORIZED", null).contains("SHA-1/SHA-256"))
        assertEquals("Erro customizado", AuthHelpers.mapFirebaseAuthError(null, "Erro customizado"))
    }
}
