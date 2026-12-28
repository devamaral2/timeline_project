package app.braid.mobile.domain.machines

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.machines.MachineDto
import app.braid.mobile.data.machines.MachinesDto
import app.braid.mobile.data.machines.toDomain
import app.braid.mobile.data.requests.ModelOptionsDto
import app.braid.mobile.data.requests.toDomain
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** As regras e os textos dos computadores da pessoa contra o que `lib/machines` do web devolveu (spec #501, ticket #527). */
class MachinesContractTest {
    private val rules = Fixtures.json("machines-rules").jsonObject
    private val now = Instant.parse(rules.getValue("now").jsonPrimitive.content)

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.texts(name: String): List<String> = getValue(name).jsonArray.map { it.jsonPrimitive.content }

    private fun JsonObject.objects(name: String): List<JsonObject> = getValue(name).jsonArray.map { it.jsonObject }

    private fun machines(element: JsonElement): List<Machine> =
        element.jsonArray.map { BraidJson.decodeFromJsonElement(MachineDto.serializer(), it).toDomain() }

    private val cases: List<JsonObject> = rules.objects("cases").also { check(it.size >= 5) { "Poucos casos de computadores" } }

    @Test
    fun `the services a local program connects are the ones of the web`() {
        for (case in cases) {
            assertEquals(case.text("name"), case.texts("services"), servicesWithLocalProgram(machines(case.getValue("machines"))))
        }
    }

    @Test
    fun `the Claude Code of the computer that runs the app counts as connected as the web says`() {
        val told = rules.objects("claudeOnHost").also { check(it.size >= 3) { "Poucos casos do Claude do computador" } }
        for (case in told) {
            val options = BraidJson.decodeFromJsonElement(ModelOptionsDto.serializer(), case.getValue("options")).toDomain()
            assertEquals(case.text("name"), case.getValue("result").jsonPrimitive.boolean, claudeOnHost(options?.companies.orEmpty()))
        }
    }

    @Test
    fun `the local way of each program, in each state, says what the web says`() {
        for (case in cases) {
            val list = machines(case.getValue("machines"))
            val perProgram = case.objects("ways")
            assertEquals(case.text("name"), MachineProgram.entries.map { it.code }, perProgram.map { it.text("program") })
            for (entry in perProgram) {
                val program = MachineProgram.entries.single { it.code == entry.text("program") }
                val expected = entry.objects("ways")
                val actual = localWays(program, list)
                val label = "${case.text("name")} ${program.code}"
                assertEquals(label, expected.map { it.text("machineId") }, actual.map { it.machineId })
                for ((way, told) in actual.zip(expected)) {
                    assertEquals(label, told.text("machineName"), way.machineName)
                    assertEquals(label, told.text("state"), way.state.code)
                    assertEquals(label, told.textOrNull("command"), way.command)
                    assertEquals(label, Instant.parse(told.text("lastSeenAt")), way.lastSeenAt)
                    assertEquals(label, told.text("text"), wayText(way, now))
                }
            }
        }
    }

    @Test
    fun `the rows of the list are the ones of the web`() {
        for (case in cases) {
            val list = machines(case.getValue("machines"))
            val expected = case.objects("rows")
            assertEquals(case.text("name"), expected.size, list.size)
            for ((machine, told) in list.zip(expected)) {
                val row = machineRow(machine, now)
                val label = "${case.text("name")} ${machine.name}"
                assertEquals(label, told.text("id"), row.id)
                assertEquals(label, told.text("name"), row.name)
                assertEquals(label, told.text("os"), row.os)
                assertEquals(label, told.text("appVersion"), row.appVersion)
                assertEquals(label, told.getValue("online").jsonPrimitive.boolean, row.online)
                assertEquals(label, told.text("status"), row.status)
                assertEquals(label, told.texts("programs"), row.programs)
            }
        }
    }

    @Test
    fun `how long ago a computer was seen reads as the web reads it`() {
        for (case in rules.objects("seen")) {
            assertEquals(case.toString(), case.text("result"), seenText(Instant.parse(case.text("lastSeenAt")), now))
        }
        assertEquals(MachineTexts.SEEN_NOW, seenText(now.plusSeconds(30), now))
    }

    @Test
    fun `the programs, the service of each and the limits are the ones of the contract`() {
        val limits = Fixtures.json("machines-limits").jsonObject
        assertEquals(limits.texts("programs"), MachineProgram.entries.map { it.code })
        val serviceProgram = limits.getValue("serviceProgram").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(serviceProgram, SERVICE_PROGRAM.mapValues { it.value.code })
        assertEquals(10, limits.getValue("maxMachines").jsonPrimitive.int)
        assertEquals(180, limits.getValue("offlineAfterSeconds").jsonPrimitive.int)
    }

    @Test
    fun `the list and the empty list of the API decode into the model without losing a program`() {
        val list = BraidJson.decodeFromJsonElement(MachinesDto.serializer(), Fixtures.json("machines-list")).machines.map { it.toDomain() }
        assertEquals(listOf("antigo", "notebook", "mesa-linux"), list.map { it.name })
        assertEquals(listOf(false, true, true), list.map { it.online })
        val notebook = list.single { it.name == "notebook" }
        assertEquals(
            listOf(
                MachineProgramEntry(MachineProgram.Claude, MachineProgramState.SignedOut, "2.1.88"),
                MachineProgramEntry(MachineProgram.OpenCode, MachineProgramState.Ready, "2.6.3"),
                MachineProgramEntry(MachineProgram.Codex, MachineProgramState.Missing, null),
            ),
            notebook.programs,
        )
        assertEquals(listOf("anthropic", "opencode"), servicesWithLocalProgram(list))
        assertTrue(BraidJson.decodeFromJsonElement(MachinesDto.serializer(), Fixtures.json("machines-list-empty")).machines.isEmpty())
    }

    @Test
    fun `a program or a state this app does not know is left out of the list, not an error`() {
        val future =
            BraidJson
                .decodeFromString(
                    MachineDto.serializer(),
                    """{"id":"m","name":"novo","os":"linux","appVersion":"1","online":true,"lastSeenAt":"2026-12-24T12:00:00.000Z",
                "models":[],"programs":[{"program":"gemini","state":"ready","version":"1"},{"program":"codex","state":"asleep","version":null},
                {"program":"codex","state":"ready","version":"0.1.0"}]}""",
                ).toDomain()
        assertEquals(listOf(MachineProgram.Codex), future.programs.map { it.program })
        assertFalse(future.programs.isEmpty())
        assertNull(localWays(MachineProgram.Claude, listOf(future)).firstOrNull())
    }

    @Test
    fun `every text is the one of the web`() {
        val texts = Fixtures.json("machines-texts").jsonObject
        val plain =
            mapOf(
                "ready" to MachineTexts.READY,
                "copy" to MachineTexts.COPY,
                "copied" to MachineTexts.COPIED,
                "title" to MachineTexts.TITLE,
                "wayHost" to MachineTexts.WAY_HOST,
                "loading" to MachineTexts.LOADING,
                "failed" to MachineTexts.FAILED,
                "retry" to MachineTexts.RETRY,
                "online" to MachineTexts.ONLINE,
                "remove" to MachineTexts.REMOVE,
                "removeNote" to MachineTexts.REMOVE_WARNING,
                "confirmRemove" to MachineTexts.CONFIRM_REMOVE,
                "removing" to MachineTexts.REMOVING,
                "removeFailed" to MachineTexts.REMOVE_FAILED,
                "seenNow" to MachineTexts.SEEN_NOW,
            )
        // Um texto que o web acrescentar sem o Android deixa este teste vermelho.
        assertEquals(texts.keys, plain.keys + setOf("empty", "programWay", "program", "loginCommand", "programState", "os", "samples"))
        for ((name, value) in plain) assertEquals(name, texts.text(name), value)
        // O único que o Android escreve por conta própria (`docs/mobile-parity.md`): o web manda "Adicionar este computador", que o
        // celular não tem. Se o web mudar este texto, a diferença precisa ser revista.
        assertTrue(texts.text("empty").contains("Adicione este"))
        assertFalse(MachineTexts.EMPTY.contains("Adicione este"))

        fun map(name: String): Map<String, String> = texts.getValue(name).jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(map("programWay"), MachineProgram.entries.associate { it.code to it.wayName })
        assertEquals(map("program"), MachineProgram.entries.associate { it.code to it.shortName })
        assertEquals(map("loginCommand"), MachineProgram.entries.associate { it.code to it.loginCommand })
        assertEquals(map("programState"), MachineProgramState.entries.associate { it.code to it.text })
        assertEquals(map("os"), map("os").keys.associateWith { MachineTexts.os(it) })

        val samples = texts.getValue("samples").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(
            mapOf(
                "wayReady" to MachineTexts.wayReady("mesa-linux"),
                "waySignedOut" to MachineTexts.waySignedOut("notebook"),
                "wayMissing" to MachineTexts.wayMissing("notebook"),
                "wayOff" to MachineTexts.wayOff("antigo", "visto há 2 h"),
                "offline" to MachineTexts.offline("visto há 2 h"),
                "appVersion" to MachineTexts.appVersion("0.4.2"),
                "programLine" to MachineTexts.programLine("Claude", "pronto"),
                "copyLabel" to MachineTexts.copyLabel("codex login"),
                "removeLabel" to MachineTexts.removeLabel("mesa-linux"),
                "removeQuestion" to MachineTexts.removeQuestion("mesa-linux"),
                "removed" to MachineTexts.removed("mesa-linux"),
            ),
            samples,
        )
        assertEquals("visto há 1 dia", MachineTexts.seenDays(1))
        assertEquals("visto há 3 dias", MachineTexts.seenDays(3))
    }
}
