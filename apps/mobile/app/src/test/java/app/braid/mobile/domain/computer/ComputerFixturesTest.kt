package app.braid.mobile.domain.computer

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.agentruns.AgentRunUpdatesPageDto
import app.braid.mobile.data.agentruns.toDomain
import app.braid.mobile.data.computer.SCREEN_PROTOCOL
import app.braid.mobile.data.computer.SCREEN_TICKET_PROTOCOL_PREFIX
import app.braid.mobile.data.computer.controlOf
import app.braid.mobile.domain.agentrun.RunConversation
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** O que foi portado do web e do contrato, contra as fixtures geradas pelas funções TS. */
class ComputerFixturesTest {
    private val texts = Fixtures.json("computer-texts").jsonObject

    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content

    private fun JsonObject.flag(name: String) = getValue(name).jsonPrimitive.booleanOrNull!!

    @Test
    fun `every text is the web one`() {
        val web = texts.getValue("texts").jsonObject.mapValues { it.value.jsonPrimitive.content }
        val app =
            mapOf(
                "title" to ComputerTexts.TITLE,
                "settingsHint" to ComputerTexts.SETTINGS_HINT,
                "eyebrow" to ComputerTexts.EYEBROW,
                "intro" to ComputerTexts.INTRO,
                "connecting" to ComputerTexts.CONNECTING,
                "connected" to ComputerTexts.CONNECTED,
                "lost" to ComputerTexts.LOST,
                "offline" to ComputerTexts.OFFLINE,
                "starting" to ComputerTexts.STARTING,
                "unavailableUnreachable" to ComputerTexts.UNAVAILABLE_UNREACHABLE,
                "unavailableLocalMode" to ComputerTexts.UNAVAILABLE_LOCAL_MODE,
                "unavailableNotConfigured" to ComputerTexts.UNAVAILABLE_NOT_CONFIGURED,
                "startFailed" to ComputerTexts.START_FAILED,
                "waitingForSlot" to ComputerTexts.WAITING_FOR_SLOT,
                "retry" to ComputerTexts.RETRY,
                "take" to ComputerTexts.TAKE,
                "cancelTake" to ComputerTexts.CANCEL_TAKE,
                "release" to ComputerTexts.RELEASE,
                "controlViewing" to ComputerTexts.CONTROL_VIEWING,
                "controlWaiting" to ComputerTexts.CONTROL_WAITING,
                "controlling" to ComputerTexts.CONTROLLING,
                "controlTaken" to ComputerTexts.CONTROL_TAKEN,
                "controlExpired" to ComputerTexts.CONTROL_EXPIRED,
                "noticeWaking" to ComputerTexts.NOTICE_WAKING,
                "noticeRunResumes" to ComputerTexts.NOTICE_RUN_RESUMES,
                "noticeStartFailed" to ComputerTexts.NOTICE_START_FAILED,
                "noticeRetryFailed" to ComputerTexts.NOTICE_RETRY_FAILED,
                "noticeRetryReady" to ComputerTexts.NOTICE_RETRY_READY,
                "shortcut" to ComputerTexts.SHORTCUT,
                "shortcutWaiting" to ComputerTexts.SHORTCUT_WAITING,
            )
        assertEquals(web, app)
    }

    @Test
    fun `waiting and control sentences match the web functions`() {
        texts.getValue("waiting").jsonArray.map { it.jsonObject }.forEach { case ->
            val args = case.getValue("args").jsonArray.map { it.jsonPrimitive.intOrNull }
            assertEquals(case.string("result"), ComputerTexts.waiting(args[0], args[1]))
        }
        texts.getValue("control").jsonArray.map { it.jsonObject }.forEach { case ->
            val control =
                case
                    .getValue("args")
                    .jsonArray
                    .single()
                    .jsonObject
            val view =
                ControlView(
                    ControlState.entries.first { it.code == control.string("state") },
                    control["reason"]?.jsonPrimitive?.content?.let { code -> ControlReason.entries.first { it.code == code } },
                )
            assertEquals(case.string("result"), ComputerTexts.control(view))
        }
    }

    @Test
    fun `the handshake subprotocols and the control messages follow the contract`() {
        val contract = texts.getValue("contract").jsonObject
        assertEquals(contract.string("protocol"), SCREEN_PROTOCOL)
        assertEquals(contract.string("ticketPrefix"), SCREEN_TICKET_PROTOCOL_PREFIX)
        assertEquals("/api/computer/screen", contract.string("screenPath"))
        assertEquals("/api/computer/screen-ticket", contract.string("ticketPath"))
        assertEquals("/api/computer/wake", contract.string("wakePath"))

        val control = Fixtures.json("computer-control").jsonObject.mapValues { controlOf(it.value.toString())!! }
        assertEquals(ControlMessage(ControlState.Controlling, null, "passe-de-teste"), control["controlling"])
        assertEquals(ControlMessage(ControlState.Waiting, null, null), control["waiting"])
        assertEquals(ControlReason.Taken, control.getValue("taken").reason)
        assertEquals(ControlReason.Expired, control.getValue("expired").reason)
        assertEquals(ControlReason.Released, control.getValue("released").reason)
        assertEquals(null, controlOf("{\"type\":\"other\",\"state\":\"viewing\"}"))
        assertEquals(null, controlOf("não é json"))
    }

    @Test
    fun `the screen tool rule matches the contract function`() {
        Fixtures.json("computer-screen-use").jsonArray.map { it.jsonObject }.forEach { case ->
            val args = case.getValue("args").jsonArray
            assertEquals(
                args.toString(),
                case.flag("result"),
                usesComputerScreen(args[0].jsonPrimitive.content, args.getOrNull(1)?.toString()),
            )
        }
    }

    @Test
    fun `the run conversation reads the computer out of the log like the web timeline`() {
        Fixtures.json("computer-run-model").jsonArray.map { it.jsonObject }.forEach { case ->
            val page = BraidJson.decodeFromString<AgentRunUpdatesPageDto>(case.getValue("updates").toString()).toDomain()
            val conversation = RunConversation.Empty.apply(page.items)
            val expected = case.getValue("expected").jsonObject

            assertEquals(case.toString(), expected.flag("usesScreen"), conversation.usesScreen)
            assertEquals(case.toString(), expected.flag("waitingScreen"), conversation.waitingScreen)
            val computer = expected.getValue("computer")
            if (computer is JsonNull) {
                assertEquals(case.toString(), null, conversation.computer)
            } else {
                val wanted = computer.jsonObject
                assertEquals(wanted.string("state"), conversation.computer?.state?.code)
                assertEquals(wanted["awake"]?.jsonPrimitive?.int, conversation.computer?.awake)
                assertEquals(wanted["max"]?.jsonPrimitive?.int, conversation.computer?.max)
            }
        }
    }
}
