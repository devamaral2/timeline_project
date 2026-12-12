package app.braid.mobile.data.requests

import app.braid.mobile.domain.request.CANCEL_REFUSED_TEXT
import app.braid.mobile.domain.request.FOOD_CANCEL_TEXT
import app.braid.mobile.domain.request.FoodRequestCancelException
import app.braid.mobile.domain.request.LOCAL_CANCEL_TEXT
import app.braid.mobile.domain.request.LocalChatCancelException
import app.braid.mobile.domain.request.RequestCancelRefusedException
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/**
 * O cancelamento recusado (409) diz o motivo que a API deu: o pedido de alimento pede para apagar o alimento, e o turno de chat
 * local só se cancela no computador (S22a, spec 346). O corpo `{ error }` é o que distingue os dois.
 */
class RequestCancelConflictTest {
    private lateinit var backend: TestBackend
    private lateinit var requests: DefaultAgentRequestRepository

    @Before
    fun setUp() {
        backend = TestBackend()
        requests = DefaultAgentRequestRepository(TestGraph(backend).apis.create(RequestsApi::class.java))
    }

    @After
    fun tearDown() = backend.close()

    private fun cancelRefusal(body: okhttp3.mockwebserver.MockResponse): RequestCancelRefusedException {
        backend.route("POST", "/api/requests/req-1/cancel", body.setResponseCode(409))
        try {
            runBlocking { requests.cancel("req-1") }
        } catch (refused: RequestCancelRefusedException) {
            return refused
        }
        fail("the 409 should have been refused")
        error("unreachable")
    }

    @Test
    fun `the food request says to delete the food`() {
        val refused = cancelRefusal(fixture("request-cancel-conflict-food"))

        assertTrue(refused is FoodRequestCancelException)
        assertEquals(FOOD_CANCEL_TEXT, refused.message)
    }

    @Test
    fun `a local chat turn says it is cancelled on the desktop only`() {
        val refused = cancelRefusal(fixture("request-cancel-conflict-local"))

        assertTrue(refused is LocalChatCancelException)
        assertEquals(LOCAL_CANCEL_TEXT, refused.message)
        assertTrue(LOCAL_CANCEL_TEXT.contains("computador"))
    }

    @Test
    fun `a 409 with no body or an unknown one is refused with the generic text, never the food one`() {
        assertEquals(CANCEL_REFUSED_TEXT, cancelRefusal(status(409)).message)
        assertEquals(
            CANCEL_REFUSED_TEXT,
            cancelRefusal(okhttp3.mockwebserver.MockResponse().setBody("""{"error":"Something else"}""")).message,
        )
    }
}
