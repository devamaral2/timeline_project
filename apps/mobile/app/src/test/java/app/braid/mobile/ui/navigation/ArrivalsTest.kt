package app.braid.mobile.ui.navigation

import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.domain.session.SessionUser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** As duas decisões que a Activity recriada (tela girada, tema, volta do segundo plano) não pode refazer. */
class ArrivalsTest {
    private fun signedIn(userId: String) = SessionState.SignedIn(SessionUser(userId, "Pessoa", "$userId@example.com"))

    @Test
    fun `signing in goes to the agenda, and losing the session goes to the login`() {
        assertEquals(SessionArrival("ana", AgendaRoute), sessionArrival(signedIn("ana"), routed = null))
        assertEquals(SessionArrival("", LoginRoute), sessionArrival(SessionState.SignedOut, routed = null))
        assertEquals(SessionArrival("", LoginRoute), sessionArrival(SessionState.SignedOut, routed = "ana"))
        assertEquals(SessionArrival("ana", AgendaRoute), sessionArrival(signedIn("ana"), routed = ""))
        assertEquals(SessionArrival("bia", AgendaRoute), sessionArrival(signedIn("bia"), routed = "ana"))
    }

    @Test
    fun `the screen stays where it was while the same person is signed in`() {
        assertNull(sessionArrival(signedIn("ana"), routed = "ana"))
        assertNull(sessionArrival(SessionState.SignedOut, routed = ""))
        assertNull(sessionArrival(SessionState.Unknown, routed = null))
        assertNull(sessionArrival(SessionState.Unknown, routed = "ana"))
    }

    @Test
    fun `a real open asks for the task and the chat of its intent`() {
        assertEquals(
            LaunchRequest(task = "task-1", chat = true),
            launchRequest(recreated = false, intentTask = "task-1", pendingTask = null, intentChat = true),
        )
    }

    @Test
    fun `a recreated activity asks again only for the task still waiting for the login`() {
        assertEquals(
            LaunchRequest(task = null, chat = false),
            launchRequest(recreated = true, intentTask = "task-1", pendingTask = null, intentChat = true),
        )
        assertEquals(
            LaunchRequest(task = "task-2", chat = false),
            launchRequest(recreated = true, intentTask = "task-1", pendingTask = "task-2", intentChat = true),
        )
    }

    @Test
    fun `the run of an approval request opens once, and survives a recreation only while it waits for the login`() {
        fun request(
            recreated: Boolean,
            pending: String?,
        ) = launchRequest(recreated, intentTask = null, pendingTask = null, intentChat = false, intentRun = "run-1", pendingRun = pending)

        assertEquals(LaunchRequest(task = null, chat = false, run = "run-1"), request(recreated = false, pending = null))
        assertEquals(LaunchRequest(task = null, chat = false), request(recreated = true, pending = null))
        assertEquals(LaunchRequest(task = null, chat = false, run = "run-2"), request(recreated = true, pending = "run-2"))
    }
}
