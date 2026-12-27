package app.braid.mobile.domain.machines

import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.machines.MachineDto
import app.braid.mobile.data.machines.MachineResultDto
import app.braid.mobile.data.machines.MachinesDto
import app.braid.mobile.data.machines.ModelRequestBodyDto
import app.braid.mobile.data.machines.toDomain
import app.braid.mobile.domain.chat.COMPUTER_BLOCK
import app.braid.mobile.domain.chat.FAVORITES_BLOCK
import app.braid.mobile.domain.chat.ModelBlock
import app.braid.mobile.domain.chat.withComputerBlock
import app.braid.mobile.support.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * Os modelos do computador contra o que `lib/machines/models.ts` do web devolveu (spec #524, ticket #533): estados, textos,
 * selos, nota, busca e o grupo do seletor, caso a caso, pelas fixtures `machines-models-*` e `model-picker-local`.
 */
class ComputerModelsContractTest {
    private val rules = Fixtures.json("machines-models-rules").jsonObject
    private val now = Instant.parse(rules.getValue("now").jsonPrimitive.content)

    private fun JsonObject.text(name: String): String = getValue(name).jsonPrimitive.content

    private fun JsonObject.textOrNull(name: String): String? = this[name]?.takeUnless { it is JsonNull }?.jsonPrimitive?.content

    private fun JsonObject.objects(name: String): List<JsonObject> = getValue(name).jsonArray.map { it.jsonObject }

    private fun JsonObject.bool(name: String): Boolean = getValue(name).jsonPrimitive.content.toBoolean()

    private fun machines(element: JsonElement): List<Machine> =
        element.jsonArray.map { BraidJson.decodeFromJsonElement(MachineDto.serializer(), it).toDomain() }

    private val cases: List<JsonObject> = rules.objects("cases")

    @Test
    fun `every state of the web is a case`() {
        assertEquals(listOf("none", "no-models-reported", "all-states", "offline-with-ready", "several"), cases.map { it.text("name") })
    }

    @Test
    fun `gigabytes read like toFixed with a comma, rounding half up`() {
        for (entry in rules.objects("gb")) {
            assertEquals(entry.toString(), entry.text("result"), formatGb(entry.getValue("bytes").jsonPrimitive.long))
        }
        // O tamanho de um arquivo que cai no meio de duas casas: o `toFixed` olha o valor exato do double, e o 0,25 é exato.
        assertEquals("0,3", formatGb(250_000_000))
        assertEquals("2,6", formatGb(2_550_000_001))
    }

    @Test
    fun `each computer group, each model, its state, percent, status, button and hints are the ones of the web`() {
        for (case in cases) {
            val expected = case.objects("groups")
            val actual = computerGroups(machines(case.getValue("machines")), now)
            val name = case.text("name")
            assertEquals(name, expected.map { it.text("machineId") }, actual.map { it.machineId })
            for ((group, told) in actual.zip(expected)) {
                assertEquals(name, told.text("machineName"), group.machineName)
                assertEquals(name, told.bool("online"), group.online)
                assertEquals(name, told.text("status"), group.status)
                val models = told.objects("models")
                assertEquals(name, models.map { it.text("key") }, group.models.map { it.key })
                for ((model, wants) in group.models.zip(models)) {
                    val label = "$name ${model.key}"
                    assertEquals(label, wants.text("machineId"), model.machineId)
                    assertEquals(label, wants.text("machineName"), model.machineName)
                    assertEquals(label, wants.text("id"), model.id)
                    assertEquals(label, wants.text("name"), model.name)
                    assertEquals(label, wants.text("company"), model.company)
                    assertEquals(label, wants.text("companyId"), model.companyId)
                    assertEquals(label, wants.text("state"), model.state.code)
                    assertEquals(label, wants.bool("ready"), model.ready)
                    assertEquals(label, wants["percent"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.int, model.percent)
                    assertEquals(label, wants.text("status"), model.status)
                    assertEquals(label, wants.textOrNull("pending"), model.pending)
                    assertEquals(label, wants.textOrNull("failure"), model.failure)
                    val action = wants["action"]?.takeUnless { it is JsonNull }?.jsonObject
                    assertEquals(label, action?.text("kind"), model.action?.kind?.code)
                    assertEquals(label, action?.text("label"), model.action?.label)
                    assertEquals(label, action?.text("text"), model.action?.text)
                }
            }
        }
    }

    @Test
    fun `the badges, the connected flag, the hint and the search words are the ones of the web`() {
        for (case in cases) {
            val list = machines(case.getValue("machines"))
            val groups = computerGroups(list, now)
            val name = case.text("name")

            val told = case.getValue("badges").jsonArray.map { it.jsonObject.text("text") to (it.jsonObject["icon"] != null) }

            assertEquals(name, told, computerBadges(groups).map { it.text to it.computer })
            assertEquals(name, case.bool("connected"), computerConnected(groups))
            assertEquals(name, case.text("note"), computerHint(groups, list.size))
            assertEquals(name, case.text("searchWords"), modelsSearchWords(groups))
        }
    }

    @Test
    fun `a search narrows the row to the models that match, and counts them, as the web does`() {
        for (case in cases) {
            val groups = computerGroups(machines(case.getValue("machines")), now)
            for (told in case.objects("queries")) {
                val label = "${case.text("name")} \"${told.text("query")}\""
                val narrowed = narrowToQuery(groups, told.text("query"))
                val expected = told.objects("groups")
                assertEquals(label, expected.map { it.text("machineId") }, narrowed.map { it.machineId })
                assertEquals(
                    label,
                    expected.map { it.getValue("models").jsonArray.map(JsonElement::textOf) },
                    narrowed.map { g ->
                        g.models.map { it.id }
                    },
                )
                assertEquals(label, told.getValue("count").jsonPrimitive.int, searchCount(groups, told.text("query")))
            }
        }
    }

    @Test
    fun `the picker group is what the computers have or can install, or none, read-only or choosable as the web has it`() {
        val local = Fixtures.json("model-picker-local").jsonObject
        assertEquals(now, Instant.parse(local.text("now")))
        assertEquals(cases.map { it.text("name") }, local.objects("cases").map { it.text("name") })
        for (case in local.objects("cases")) {
            val list = machines(case.getValue("machines"))
            val name = case.text("name")
            checkGroup("$name (read-only)", computerPickerGroup(list, emptyList()), case["group"])
            checkGroup("$name (choosable)", computerPickerGroup(list, emptyList(), choosable = true), case["choosable"])
        }
        assertTrue(local.objects("cases").any { it["group"] is JsonNull })
        // Sem computador com modelos, a aba mostra o que dá para instalar.
        val fromCatalog = local.getValue("catalog").jsonObject
        val models = fromCatalog.getValue("models").jsonArray.map { it.jsonObject }
        val catalog =
            models.map { CatalogModel(it.text("id"), it.text("name"), it.text("company"), it.text("companyId"), it.text("bytes").toLong()) }
        checkGroup("catalog", computerPickerGroup(emptyList(), catalog, choosable = true), fromCatalog["group"])
        // Na conversa, o modelo de um computador desligado aparece sem ação, com o motivo; o do ligado se escolhe.
        val several = local.objects("cases").single { it.text("name") == "several" }
        val rows = checkNotNull(computerPickerGroup(machines(several.getValue("machines")), emptyList(), choosable = true)).rows
        assertEquals(listOf(true, false), rows.take(2).map { it.selectable })
        assertEquals(listOf(null, ComputerModelTexts.PICKER_OFFLINE), rows.take(2).map { it.reason })
    }

    private fun checkGroup(
        name: String,
        group: ComputerPickerGroup?,
        expected: JsonElement?,
    ) {
        val told = expected?.takeUnless { it is JsonNull }?.jsonObject
        if (told == null) {
            assertNull(name, group)
            return
        }
        requireNotNull(group) { name }
        assertEquals(name, told.text("title"), group.title)
        assertEquals(name, told.text("explanation"), group.explanation)
        val rows = told.objects("rows")
        assertEquals(name, rows.map { it.text("key") }, group.rows.map { it.key })
        for ((row, wants) in group.rows.zip(rows)) {
            assertEquals(name, wants.text("machineId"), row.machineId)
            assertEquals(name, wants.text("modelId"), row.modelId)
            assertEquals(name, wants.text("name"), row.name)
            assertEquals(name, wants.text("companyId"), row.companyId)
            assertEquals(name, wants.text("detail"), row.detail)
            assertEquals(name, wants.bool("selectable"), row.selectable)
            assertEquals(name, wants.textOrNull("reason"), row.reason)
            assertEquals(name, wants.textOrNull("favoriteId"), row.favoriteId)
        }
    }

    @Test
    fun `the catalog lists in the row when no computer reported a model, and the hint says why`() {
        val told = Fixtures.json("machines-models-catalog").jsonObject
        val catalog =
            BraidJson
                .decodeFromJsonElement(MachinesDto.serializer(), Fixtures.json("machines-models-list"))
                .toDomain()
                .catalog
        assertEquals(told.objects("catalog").map { it.text("id") }, catalog.map { it.id })
        assertEquals(told.objects("catalog").map { it.text("name") }, catalog.map { it.name })

        val groups = listedGroups(emptyList(), catalog)
        val expected = told.objects("groups")
        assertEquals(expected.size, groups.size)
        assertTrue(groups.all(::isCatalogGroup))
        for ((model, wants) in groups.single().models.zip(expected.single().objects("models"))) {
            assertEquals(wants.text("key"), model.key)
            assertEquals(wants.text("status"), model.status)
            assertEquals(wants.text("state"), model.state.code)
            assertEquals(wants.bool("ready"), model.ready)
            val action = wants.getValue("action").jsonObject
            assertEquals(action.text("kind"), model.action?.kind?.code)
            assertEquals(action.text("label"), model.action?.label)
            assertEquals(action.text("text"), model.action?.text)
            assertTrue(isCatalogModel(model))
        }
        assertEquals(told.text("note"), computerHint(groups, 0))
        assertEquals(told.text("noteWithMachine"), computerHint(groups, 1))
        // Com um computador que já relatou modelos, o catálogo some: a linha lista os modelos dele.
        val reported = computerGroups(machines(cases.single { it.text("name") == "all-states" }.getValue("machines")), now)
        assertEquals(reported, listedGroups(reported, catalog))
        assertEquals(emptyList<ComputerGroup>(), listedGroups(emptyList(), emptyList()))
    }

    @Test
    fun `the picker puts the computer tab right after the favorites`() {
        val local = Fixtures.json("model-picker-local").jsonObject
        val several = machines(local.objects("cases").single { it.text("name") == "several" }.getValue("machines"))
        val group = checkNotNull(computerPickerGroup(several, emptyList()))
        val blocks =
            listOf(
                ModelBlock(FAVORITES_BLOCK, "Favoritos", emptyList(), count = 0),
                ModelBlock("openrouter", "OpenRouter", emptyList(), count = 3),
            )

        val with = withComputerBlock(blocks, group)

        assertEquals(listOf(FAVORITES_BLOCK, COMPUTER_BLOCK, "openrouter"), with.map { it.id })
        assertEquals(ComputerModelTexts.PICKER_TITLE, with[1].name)
        assertEquals(group.rows.size, with[1].count)
        assertEquals(blocks, withComputerBlock(blocks, null))
        assertEquals(listOf(2, group.rows.size, 3), withComputerBlock(blocks, group, starred = 2).map { it.count })
    }

    @Test
    fun `the search of the computer tab finds the same rows as the web`() {
        val fixture = Fixtures.json("model-picker-local").jsonObject
        val models =
            fixture
                .getValue("catalog")
                .jsonObject
                .getValue("models")
                .jsonArray
                .map { it.jsonObject }
        val catalog =
            models.map { CatalogModel(it.text("id"), it.text("name"), it.text("company"), it.text("companyId"), it.text("bytes").toLong()) }
        val rows = checkNotNull(computerPickerGroup(emptyList(), catalog, choosable = true)).rows
        for (case in fixture.objects("search")) {
            val query = case.getValue("query").jsonPrimitive.content
            assertEquals(
                query,
                case.getValue("result").jsonArray.map { it.jsonPrimitive.content },
                searchComputerRows(rows, query).map { it.key },
            )
        }
    }

    @Test
    fun `the computer models saved to the favorites come in the saved order, only the installed ones`() {
        for (case in Fixtures.json("model-picker-local").jsonObject.objects("favorites")) {
            val group = computerPickerGroup(machines(case.getValue("machines")), emptyList(), choosable = true)
            val rows = favoriteComputerRows(group, case.getValue("favorites").jsonArray.map { it.jsonPrimitive.content })
            assertEquals(case.getValue("result").jsonArray.map { it.jsonPrimitive.content }, rows.map { it.key })
        }
    }

    @Test
    fun `every text is the one of the web`() {
        val texts = Fixtures.json("machines-models-texts").jsonObject
        val plain =
            mapOf(
                "title" to ComputerModelTexts.TITLE,
                "searchWords" to ComputerModelTexts.SEARCH_WORDS,
                "badgeIdle" to ComputerModelTexts.BADGE_IDLE,
                "badgeOff" to ComputerModelTexts.BADGE_OFF,
                "noteInstall" to ComputerModelTexts.HINT_INSTALL,
                "noteNoModels" to ComputerModelTexts.HINT_NO_MODELS,
                "noteMany" to ComputerModelTexts.HINT_MANY,
                "machineOn" to ComputerModelTexts.MACHINE_ON,
                "download" to ComputerModelTexts.DOWNLOAD,
                "stop" to ComputerModelTexts.STOP,
                "cancelRequest" to ComputerModelTexts.CANCEL_REQUEST,
                "requestDownloadOn" to ComputerModelTexts.REQUEST_DOWNLOAD_ON,
                "requestDownloadOff" to ComputerModelTexts.REQUEST_DOWNLOAD_OFF,
                "requestStopOn" to ComputerModelTexts.REQUEST_STOP_ON,
                "requestStopOff" to ComputerModelTexts.REQUEST_STOP_OFF,
                "requestFailed" to ComputerModelTexts.REQUEST_FAILED,
                "requestGone" to ComputerModelTexts.REQUEST_GONE,
                "requestDoesNotFit" to ComputerModelTexts.REQUEST_DOES_NOT_FIT,
                "pickerTitle" to ComputerModelTexts.PICKER_TITLE,
                "pickerStrip" to ComputerModelTexts.PICKER_STRIP,
                "pickerExplanation" to ComputerModelTexts.PICKER_EXPLANATION,
                "catalogModels" to ComputerModelTexts.CATALOG_MODELS,
                "requestNeedsApp" to ComputerModelTexts.REQUEST_NEEDS_APP,
                "pickerChoosable" to ComputerModelTexts.PICKER_CHOOSABLE,
                "pickerOffline" to ComputerModelTexts.PICKER_OFFLINE,
                "pickerInstall" to ComputerModelTexts.PICKER_INSTALL,
                "pickerNeedsApp" to ComputerModelTexts.PICKER_NEEDS_APP,
                "pickerToInstall" to ComputerModelTexts.PICKER_TO_INSTALL,
            )
        // Um texto que o web acrescentar sem o Android deixa este teste vermelho.
        assertEquals(texts.keys, plain.keys + setOf("fit", "failure", "samples"))
        for ((name, value) in plain) assertEquals(name, texts.text(name), value)

        fun map(name: String): Map<String, String> = texts.getValue(name).jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(map("fit"), ModelFit.entries.associate { it.code to it.text })
        assertEquals(map("failure"), ModelFailure.entries.associate { it.code to ComputerModelTexts.failure(it) })

        val samples = texts.getValue("samples").jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(
            mapOf(
                "badgeReadyOne" to ComputerModelTexts.badgeReady(1, "Gemma 4 E2B"),
                "badgeReadyMany" to ComputerModelTexts.badgeReady(2, "Gemma 4 E2B"),
                "badgeDownloadingOne" to ComputerModelTexts.badgeDownloading(42, 1),
                "badgeDownloadingMany" to ComputerModelTexts.badgeDownloading(42, 2),
                "noteOne" to ComputerModelTexts.hintOne("estação"),
                "machineOff" to ComputerModelTexts.machineOff("visto há 2 h"),
                "machineHeading" to ComputerModelTexts.machineHeading("estação", "ligado"),
                "machineModels" to ComputerModelTexts.machineModels("estação"),
                "gb" to ComputerModelTexts.gb("2,6"),
                "statusAvailable" to ComputerModelTexts.statusAvailable("2,6", "roda bem"),
                "statusDownloading" to ComputerModelTexts.statusDownloading("1,3", "2,6", 50),
                "statusReady" to ComputerModelTexts.statusReady("2,6"),
                "downloadLabel" to ComputerModelTexts.downloadLabel("Qwen 3 4B", "2,5", "estação"),
                "stopLabel" to ComputerModelTexts.stopLabel("Qwen 3 4B", "estação"),
                "cancelLabel" to ComputerModelTexts.cancelLabel("Qwen 3 4B", "estação"),
                "requested" to ComputerModelTexts.requested("Qwen 3 4B"),
                "stopRequested" to ComputerModelTexts.stopRequested("Qwen 3 4B"),
                "pickerDetail" to ComputerModelTexts.pickerDetail("2,6", "estação", true, null),
                "pickerDetailToInstall" to ComputerModelTexts.pickerDetail("2,6", null, false, ComputerModelTexts.PICKER_TO_INSTALL),
                "pickerDownloading" to ComputerModelTexts.pickerDownloading(42),
            ),
            samples,
        )
    }

    @Test
    fun `the list, the request answer and the report answer decode into the model without losing a state`() {
        val list =
            BraidJson
                .decodeFromJsonElement(
                    MachinesDto.serializer(),
                    Fixtures.json("machines-models-list"),
                ).machines
                .map { it.toDomain() }
        assertEquals(listOf("notebook-velho", "estação", "mesa-linux"), list.map { it.name })
        val desk = list.single { it.name == "estação" }
        assertEquals(
            listOf(
                "pronto",
                "baixando",
                "para-baixar",
                "nao-cabe",
                "sem-espaco",
                "pedido-baixar",
                "pedido-parar",
                "pedido-cancelado",
            ),
            desk.models.map {
                it.id
            },
        )
        val downloading = desk.models.single { it.id == "baixando" }
        assertEquals(ModelState.Downloading, downloading.state)
        assertEquals(5_200_000_000L, downloading.bytes)
        assertEquals(2_600_000_000L, downloading.downloadedBytes)
        assertEquals(60_000_000_000L, desk.models.single { it.id == "nao-cabe" }.bytes)
        assertEquals(ModelFit.No, desk.models.single { it.id == "nao-cabe" }.fit)
        assertEquals(ModelFailure.NoSpace, desk.models.single { it.id == "sem-espaco" }.failure)
        val asked = desk.models.single { it.id == "pedido-baixar" }.request
        assertEquals(ModelRequestAction.Download, asked?.action)
        assertEquals(7L, asked?.id)
        assertEquals(Instant.parse("2026-12-24T11:55:00Z"), asked?.requestedAt)
        assertTrue(list.single { it.name == "mesa-linux" }.models.isEmpty())

        val request = Fixtures.json("machines-models-request").jsonObject
        assertEquals(
            request.getValue("download").toString(),
            BraidJson.encodeToString(ModelRequestBodyDto.serializer(), ModelRequestBodyDto(ModelRequestAction.Download.code)),
        )
        assertEquals(
            request.getValue("stop").toString(),
            BraidJson.encodeToString(ModelRequestBodyDto.serializer(), ModelRequestBodyDto(ModelRequestAction.Stop.code)),
        )
        val answered = BraidJson.decodeFromJsonElement(MachineResultDto.serializer(), request.getValue("result")).machine.toDomain()
        assertEquals(desk.models, answered.models)

        // O relato é do app do computador: o Android só lê a máquina da resposta e confere que cada pedido a cumprir está no modelo.
        val result = Fixtures.json("machines-models-report-result").jsonObject
        val reported = BraidJson.decodeFromJsonElement(MachineDto.serializer(), result.getValue("machine")).toDomain()
        val pending = result.getValue("requests").jsonArray.map { it.jsonObject }
        assertEquals(
            pending.map { it.text("modelId") to it.getValue("id").jsonPrimitive.long },
            reported.models.mapNotNull { model -> model.request?.let { model.id to it.id } },
        )
        assertTrue(Fixtures.json("machines-models-report").jsonObject.getValue("models") is JsonArray)
    }

    @Test
    fun `a state this app does not know leaves the model out, a failure or request it does not know leaves only that out`() {
        val machine =
            BraidJson
                .decodeFromString(
                    MachineDto.serializer(),
                    """{"id":"m","name":"novo","os":"linux","appVersion":"1","online":true,"lastSeenAt":"2026-12-24T12:00:00.000Z","programs":[],
                "models":[
                {"id":"a","name":"A","company":"X","companyId":"x","bytes":1,"fit":"good","state":"paused","downloadedBytes":null,"failure":null,"request":null},
                {"id":"b","name":"B","company":"X","companyId":"x","bytes":1,"fit":"good","state":"available","downloadedBytes":null,"failure":"stalled",
                "request":{"id":3,"action":"pause","requestedAt":"2026-12-24T12:00:00.000Z"}}]}""",
                ).toDomain()
        assertEquals(listOf("b"), machine.models.map { it.id })
        assertNull(machine.models.single().failure)
        assertNull(machine.models.single().request)
    }
}

private fun JsonElement.textOf(): String = jsonPrimitive.content
