package com.tropaai.mobile.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelsTest {
    @Test
    fun remoteTaskProgressCanBeNullWhenUnknown() {
        val task = RemoteTask(
            id = "t1",
            title = "Executar comando",
            prompt = "Verificar status do PC",
            kind = "chat",
            status = "queued",
            progressPct = null,
            resultSummary = null,
            errorMessage = null,
            screenshotDataUrl = null,
            createdAt = "2026-12-23T20:00:00Z"
        )
        assertNull(task.progressPct)
        assertEquals("queued", task.status)
    }

    @Test
    fun pairedDeviceDefaultsHonestRemoteScreenAndLocationFlags() {
        val pc = PairedDevice(
            id = "pc_1",
            name = "Meu PC",
            osLabel = "Windows 11",
            role = "desktop_host",
            status = "online",
            executionState = "idle",
            allowRemoteScreen = false,
            lastSeenAt = "2026-12-23T20:00:00Z"
        )
        assertFalse(pc.allowRemoteScreen)
        assertFalse(pc.locationSharingEnabled)
        assertNull(pc.manufacturer)
        assertNull(pc.lastLocation)
        assertEquals("desktop_host", pc.role)
    }

    @Test
    fun sixDigitPairingCodeValidationWorksStrictly() {
        assertTrue(isValidSixDigitPairingCode("123456"))
        assertTrue(isValidSixDigitPairingCode("123 456"))
        assertFalse(isValidSixDigitPairingCode("12345"))
        assertFalse(isValidSixDigitPairingCode("12345678"))
        assertFalse(isValidSixDigitPairingCode("12AB56"))
        assertEquals("123456", normalizePairingCode("12a3-45678"))
    }

    @Test
    fun localAndPcAlarmsAreDistinct() {
        val pcAlarm = TropaAlarm("a1", "Reunião", "2026-12-24", "09:00", "once", true, isPhoneLocal = false)
        val phoneAlarm = TropaAlarm("a2", "Acordar", "2026-12-24", "07:00", "daily", true, isPhoneLocal = true)
        assertFalse(pcAlarm.isPhoneLocal)
        assertTrue(phoneAlarm.isPhoneLocal)
    }
}
