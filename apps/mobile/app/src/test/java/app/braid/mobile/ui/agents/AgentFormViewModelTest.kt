package app.braid.mobile.ui.agents

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.domain.agents.AgentAccess
import app.braid.mobile.domain.agents.AgentField
import app.braid.mobile.domain.agents.AgentPermission
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.FeatureGroup
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.SUGGESTED_PROGRAMS
import app.braid.mobile.domain.agents.SkillState
import app.braid.mobile.domain.agents.featureGroups
import app.braid.mobile.domain.agents.featuresOf
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.RequestGate
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AgentFormViewModelTest {
    private lateinit var server: AgentsBackend
    private val created = mutableListOf<AgentFormViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        server = AgentsBackend()
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        server.close()
        resetTestMain()
    }

    private fun newViewModel(savedState: SavedStateHandle = SavedStateHandle()) =
        AgentFormViewModel(savedState, server.store, server.models, server.graph.sessionRepository).also { created += it }

    private suspend fun AgentFormViewModel.until(predicate: (AgentFormUiState) -> Boolean) = state.first(predicate)

    private val AgentFormViewModel.form get() = requireNotNull(state.value.form)

    /** A pessoa com a lista já lida, como quando a tela ou o seletor abrem a ficha. */
    private suspend fun loaded(savedState: SavedStateHandle = SavedStateHandle()): AgentFormViewModel {
        server.store.load()
        server.store.state.first { it.data != null }
        return newViewModel(savedState)
    }

    private fun agent(id: String): PersonAgent =
        requireNotNull(server.store.state.value.data)
            .agents
            .first { it.id == id }

    private suspend fun AgentFormViewModel.editing(id: String = "ag-reviewer"): AgentFormViewModel {
        openEdit(agent(id), withModel = true)
        until { it.picker != null }
        return this
    }

    /** Mexe nos interruptores com estes ids, como a ficha faz. */
    private fun AgentFormViewModel.turn(
        ids: List<String>,
        on: Boolean,
    ) = setItems(
        featureGroups(
            form.draft,
            requireNotNull(server.store.state.value.data).skills,
        ).flatMap { group -> group.items.filter { it.id in ids } },
        on,
    )

    private val AgentFormViewModel.installer get() = requireNotNull(form.installer)

    private val AgentFormViewModel.reader get() = requireNotNull(form.reader)

    private suspend fun AgentFormViewModel.idle() = until { it.form?.installer?.busy == null }

    private fun rename(name: String) =
        Fixtures
            .json(name)
            .jsonObject
            .getValue("name")
            .jsonPrimitive.content

    @Test
    fun `an example fills a new agent, and creating it sends the draft and says it was created`() =
        runTest {
            val viewModel = loaded()

            viewModel.openNew(withModel = true)
            assertEquals(
                listOf("Finanças", "Estudos", "Viagens", "Treino"),
                viewModel.state.value.templates
                    .map { it.name },
            )
            viewModel.applyTemplate(
                viewModel.state.value.templates
                    .first(),
            )
            assertEquals("Finanças", viewModel.form.draft.name)
            assertEquals("wallet", viewModel.form.draft.icon)
            viewModel.submit()
            val done = viewModel.until { it.result != null }

            assertNull(done.form)
            val result = done.result as AgentFormResult.Saved
            assertEquals(rename("person-agent-saved"), result.agent.name)
            assertTrue(result.created)
            assertEquals(
                """{"name":"Finanças","icon":"wallet","when":"Contas, gastos e orçamento do mês",""" +
                    """"how":"Mostre os valores em reais e avise o que vence primeiro.","access":"organizador",""" +
                    """"features":null,"skills":[],"programs":null}""",
                server.bodies("POST", AGENTS_PATH).single(),
            )
            viewModel.consumeResult()
            assertNull(viewModel.state.value.result)
        }

    @Test
    fun `the errors stay in their fields until the person types, and nothing is sent`() =
        runTest {
            val viewModel = loaded()
            viewModel.openNew(withModel = true)

            viewModel.submit()
            assertEquals(
                mapOf(
                    AgentField.Name to "Dê um nome ao agente.",
                    AgentField.When to "Diga quando usar, para o roteador saber escolher.",
                ),
                viewModel.form.errors,
            )
            assertEquals(1, viewModel.form.refusals)

            viewModel.setName("  nutricao ")
            assertEquals(setOf(AgentField.When), viewModel.form.errors.keys)
            viewModel.submit()
            assertEquals("Já existe um agente com esse nome.", viewModel.form.errors[AgentField.Name])

            viewModel.setName("a".repeat(40))
            assertEquals("a".repeat(30), viewModel.form.draft.name)
            viewModel.setWhen("Plantas")
            assertTrue(viewModel.form.errors.isEmpty())
            assertEquals(emptyList<String>(), server.writes())
        }

    @Test
    fun `a save that fails keeps what was typed and says where the problem is`() =
        runTest {
            val refusals = Fixtures.json("person-agent-refusals").jsonObject
            val sensitive = Fixtures.text("sensitive-data-refusal")
            server.backend.route(
                "POST",
                AGENTS_PATH,
                status(409).setBody(refusals.getValue("taken").toString()),
                status(400).setBody(refusals.getValue("modelKey").toString()),
                status(500),
                status(400).setBody(sensitive),
            )
            val viewModel = loaded()
            viewModel.openNew(withModel = true)
            viewModel.setName("Jardim")
            viewModel.setWhen("Plantas")
            viewModel.setHow("Regue pouco.")

            suspend fun send(): Map<AgentField, String> {
                val before = viewModel.form.refusals
                viewModel.submit()
                assertEquals(AgentBusy.Saving, viewModel.form.busy)
                return requireNotNull(viewModel.until { it.form?.busy == null && (it.form?.refusals ?: 0) > before }.form).errors
            }

            assertEquals(mapOf(AgentField.Name to "Já existe um agente com esse nome."), send())
            assertEquals(
                mapOf(AgentField.Model to "Falta a chave deste modelo. Ligue o serviço em Provedores ou escolha outro."),
                send(),
            )
            assertEquals(mapOf(AgentField.Form to AgentTexts.SAVE_FAILED), send())
            val written =
                Fixtures
                    .json("sensitive-data-refusal")
                    .jsonObject
                    .getValue("error")
                    .jsonPrimitive.content
            assertEquals(mapOf(AgentField.Form to written), send())

            assertEquals("Jardim", viewModel.form.draft.name)
            assertEquals("Plantas", viewModel.form.draft.whenToUse)
            assertEquals("Regue pouco.", viewModel.form.draft.how)
        }

    @Test
    fun `editing sends what the form has, and the model only when one was chosen in it`() =
        runTest {
            val viewModel = loaded().editing()
            assertEquals("Revisor", viewModel.form.savedName)
            assertTrue(
                viewModel.state.value.templates
                    .isEmpty(),
            )

            viewModel.setName("Crítico")
            viewModel.setIcon("scale")
            viewModel.setPermission(AgentPermission.Internet, on = true)
            viewModel.submit()
            val result = viewModel.until { it.result != null }.result as AgentFormResult.Saved

            assertEquals(false, result.created)
            assertEquals(
                """{"name":"Crítico","icon":"scale","when":"Conferir um trabalho pronto",""" +
                    """"how":"Aponte os erros, do mais grave ao mais leve.","access":"researcher",""" +
                    """"features":null,"skills":[],"programs":null}""",
                server.bodies("PATCH", agentPath("ag-reviewer")).single(),
            )
            assertEquals("Crítico", agent("ag-reviewer").name)
        }

    @Test
    fun `what the agent may use goes in the change, with the program still being typed`() =
        runTest {
            val viewModel = loaded().editing()
            viewModel.setPermission(AgentPermission.Internet, on = true)
            viewModel.setPermission(AgentPermission.Files, on = true)
            viewModel.setPermission(AgentPermission.Read, on = false)
            viewModel.turn(featuresOf(AgentAccess.AppWebAndCode) - "computer.terminal", on = false)
            viewModel.setAnyProgram(false)
            for (name in SUGGESTED_PROGRAMS - "git") viewModel.setProgram(name, on = false)
            viewModel.typeProgram("git push")
            viewModel.addProgram()
            assertEquals(mapOf(AgentField.Program to AgentTexts.PROGRAM_INVALID), viewModel.form.errors)

            // O campo com erro é aberto ao salvar, para receber o foco.
            assertTrue(viewModel.form.openGroups.isEmpty())
            viewModel.submit()
            assertEquals(setOf(FeatureGroup.Computer), viewModel.form.openGroups)
            assertEquals(emptyList<String>(), server.writes())

            viewModel.typeProgram("make")
            assertTrue(viewModel.form.errors.isEmpty())
            viewModel.addProgram()
            assertEquals("", viewModel.form.draft.typedProgram)
            viewModel.typeProgram("docker")
            viewModel.submit()
            viewModel.until { it.result != null }

            val body = server.bodies("PATCH", agentPath("ag-reviewer")).single()
            assertTrue(
                body,
                body.endsWith(""""access":"coder","features":["computer.terminal"],"skills":[],"programs":["git","make","docker"]}"""),
            )
        }

    @Test
    fun `an agent opens with the features and programs that were saved`() =
        runTest {
            val draft = loaded().editing("ag-programmer").form.draft

            assertEquals(listOf("app.read", "computer.read", "computer.terminal"), draft.features)
            assertEquals(listOf("git", "docker"), draft.programs)
        }

    @Test
    fun `a skill installed from the form is on in it, and only the save tells the agent`() =
        runTest {
            val viewModel = loaded().editing()
            viewModel.openInstaller()
            viewModel.typeSkillSource(" dono/skills ")
            viewModel.searchSkills(viewModel.installer.source)
            assertEquals(SKILL_SEARCH, viewModel.installer.busy)
            viewModel.idle()

            assertEquals(
                "dono/skills",
                server.backend
                    .requestsTo("GET", AVAILABLE_SKILLS_PATH)
                    .single()
                    .requestUrl
                    ?.queryParameter("source"),
            )
            val found = requireNotNull(viewModel.installer.found)
            assertEquals(listOf(SkillState.New, SkillState.App, SkillState.Installed, SkillState.Update), found.skills.map { it.state })
            viewModel.installSkill(found.skills.first())
            viewModel.idle()

            assertEquals(
                """{"source":"dono/skills","commit":"${found.commit}","path":"skills/pdf"}""",
                server.bodies("POST", SKILLS_PATH).single(),
            )
            assertTrue(viewModel.installer.notice, viewModel.installer.notice.startsWith("pdf instalada e ligada neste agente."))
            assertEquals(SkillState.Installed, requireNotNull(viewModel.installer.found).skills.first().state)
            assertEquals(
                listOf("pdf", "planilhas", "receitas"),
                viewModel.state.value.data
                    ?.skills
                    ?.map { it.name },
            )

            // O voltar do sistema fecha só esta camada.
            viewModel.back()
            assertNull(viewModel.form.installer)
            viewModel.submit()
            viewModel.until { it.result != null }
            val body = server.bodies("PATCH", agentPath("ag-reviewer")).single()
            assertTrue(body, body.contains(""""skills":["sk-pdf"]"""))
        }

    @Test
    fun `a repository that is not found says so, and the next search clears it`() =
        runTest {
            val refusal =
                Fixtures
                    .json("person-agent-refusals")
                    .jsonObject
                    .getValue("skillSource")
                    .toString()
            server.backend.route("GET", AVAILABLE_SKILLS_PATH, status(404).setBody(refusal), fixture("skills-available"))
            val viewModel = loaded().editing()
            viewModel.openInstaller()

            viewModel.searchSkills("dono/nada")
            viewModel.idle()
            assertEquals(
                SkillProblem(SKILL_SEARCH, "Não achei esse repositório. Confira o nome e se ele é público."),
                viewModel.installer.problem,
            )
            assertNull(viewModel.installer.found)

            viewModel.searchSkills("dono/skills")
            viewModel.idle()
            assertNull(viewModel.installer.problem)
            assertNotNull(viewModel.installer.found)
        }

    @Test
    fun `removing a skill asks first and takes it off the list`() =
        runTest {
            val viewModel = loaded().editing("ag-nutri")
            assertEquals(listOf("sk-receitas"), viewModel.form.draft.skills)
            val skill =
                requireNotNull(viewModel.state.value.data)
                    .skills
                    .first { it.id == "sk-receitas" }
            viewModel.openInstaller()
            viewModel.askRemoveSkill(skill.id)
            assertEquals(emptyList<String>(), server.writes())

            viewModel.removeSkill(skill)
            viewModel.idle()

            assertEquals(listOf("DELETE $SKILLS_PATH/sk-receitas"), server.writes())
            assertNull(viewModel.installer.removing)
            assertEquals("receitas removida.", viewModel.installer.notice)
            assertEquals(
                listOf("sk-planilhas"),
                viewModel.state.value.data
                    ?.skills
                    ?.map { it.id },
            )
        }

    private val sonnet = ModelSelection(ModelProvider.Anthropic, "claude-sonnet-5-6", ModelEffort.Medium)

    @Test
    fun `the files of a skill open over the form, with the main one open, and back returns to it`() =
        runTest {
            val viewModel = loaded().editing()
            val skill =
                featureGroups(viewModel.form.draft, emptyList())
                    .first { it.group == FeatureGroup.Skills }
                    .items
                    .first { it.id == "skill.grilling" }

            viewModel.openSkillFiles(skill)
            assertEquals("Questionar um plano", viewModel.reader.target.title)
            assertNull(viewModel.reader.files)
            viewModel.until { it.form?.reader?.files != null }
            assertEquals(listOf("SKILL.md", "references/medidas.md"), viewModel.reader.files?.map { it.path })
            assertEquals(setOf("SKILL.md"), viewModel.reader.open)

            viewModel.toggleFile("references/medidas.md")
            viewModel.toggleFile("SKILL.md")
            assertEquals(setOf("references/medidas.md"), viewModel.reader.open)

            viewModel.back()
            assertNull(viewModel.form.reader)
            assertEquals("Revisor", viewModel.form.draft.name)
            assertEquals(emptyList<String>(), server.writes())
        }

    @Test
    fun `the agent file shows the draft, and a reading that fails can be tried again`() =
        runTest {
            val viewModel = loaded()
            viewModel.openNew(withModel = false)
            viewModel.setName("Jardim")
            viewModel.setHow("Regue pouco.")
            server.backend.route("GET", ROLE_FILES_PATH, status(500))

            viewModel.openAgentFile()
            viewModel.until { it.form?.reader?.failed == true }
            assertNull(viewModel.reader.files)

            server.backend.route("GET", ROLE_FILES_PATH, fixture("role-files"))
            viewModel.retryFiles()
            viewModel.until { it.form?.reader?.files != null }
            val text = requireNotNull(viewModel.reader.files).single().content
            assertTrue(text, text.startsWith("# Papel: organizador"))
            assertTrue(text, text.contains("## Agente: Jardim") && text.endsWith("Regue pouco."))
        }

    @Test
    fun `the model picked over the form only counts when the form is saved`() =
        runTest {
            val viewModel = loaded().editing()
            assertEquals("Igual à conversa", viewModel.state.value.model.name)

            viewModel.openPicker()
            val pick = requireNotNull(viewModel.until { it.form?.picking != null }.form?.picking)
            assertNull(pick.asked)
            viewModel.pickChanged(sonnet, pick.memory)
            assertEquals("Igual à conversa", viewModel.state.value.model.name)
            viewModel.closePicker()

            assertNull(viewModel.form.picking)
            assertEquals("Claude Sonnet 5.6", viewModel.state.value.model.name)
            assertEquals(emptyList<String>(), server.writes())

            viewModel.close()
            assertNull(viewModel.state.value.form)
            viewModel.editing()
            assertEquals("Igual à conversa", viewModel.state.value.model.name)
            assertEquals(emptyList<String>(), server.writes())

            viewModel.openPicker()
            viewModel.until { it.form?.picking != null }
            viewModel.pickChanged(sonnet, viewModel.form.picking!!.memory)
            viewModel.closePicker()
            viewModel.submit()
            viewModel.until { it.result != null }

            val body = server.bodies("PATCH", agentPath("ag-reviewer")).single()
            assertTrue(body, body.endsWith(""""model":{"provider":"anthropic","model":"claude-sonnet-5-6","effort":"medium"}}"""))
        }

    @Test
    fun `going back to following the conversation sends a null model`() =
        runTest {
            server.backend.route("PATCH", agentPath("ag-programmer"), fixture("person-agent-edited"))
            val viewModel = loaded().editing("ag-programmer")

            viewModel.openPicker()
            viewModel.until { it.form?.picking != null }
            viewModel.pickChanged(null, viewModel.form.picking!!.memory)
            viewModel.closePicker()
            viewModel.submit()
            viewModel.until { it.result != null }

            val body = server.bodies("PATCH", agentPath("ag-programmer")).single()
            assertTrue(body, body.endsWith(""""model":null}"""))
        }

    @Test
    fun `without options the picker says why it does not open`() =
        runTest {
            server.backend.route("GET", OPTIONS_PATH, status(404))
            val viewModel = loaded()
            viewModel.openNew(withModel = true)

            viewModel.openPicker()
            val state = viewModel.until { it.form?.errors?.containsKey(AgentField.Model) == true }

            assertEquals(AgentTexts.MODELS_UNAVAILABLE, state.form?.errors?.get(AgentField.Model))
            assertNull(state.form?.picking)
        }

    @Test
    fun `a removed agent comes back with its origin, and a checker does not keep a model it cannot take`() =
        runTest {
            server.backend.route("GET", AGENTS_PATH, fixture("person-agents-removed"))
            val viewModel = loaded()
            viewModel.openNew(withModel = true)
            val templates = viewModel.state.value.templates
            assertEquals(listOf("Revisor", "Verificador"), templates.take(2).map { it.name })

            viewModel.openPicker()
            viewModel.until { it.form?.picking != null }
            viewModel.pickChanged(
                ModelSelection(ModelProvider.OpenAi, "gpt-6.2-sol", ModelEffort.Low),
                viewModel.form.picking!!.memory,
            )
            viewModel.closePicker()
            assertNotNull(viewModel.form.draft.model)
            viewModel.applyTemplate(templates[1])

            assertNull(viewModel.form.draft.model)
            viewModel.submit()
            viewModel.until { it.result != null }
            assertEquals("""{"name":"Verificador","icon":"shield","origin":"checker"}""", server.bodies("POST", AGENTS_PATH).single())
        }

    @Test
    fun `what was typed comes back to a new screen before the agents are read`() =
        runTest {
            val savedState = SavedStateHandle()
            val first = loaded(savedState)
            first.openNew(withModel = true)
            first.setName("Jardim")
            first.setIcon("house")
            first.setWhen("Plantas")
            first.setPermission(AgentPermission.Internet, on = true)
            first.setPermission(AgentPermission.Files, on = true)
            first.turn(listOf("app.projects"), on = false)
            first.turn(listOf("sk-receitas"), on = true)
            first.setAnyProgram(false)
            first.typeProgram("docker")
            first.openPicker()
            first.until { it.form?.picking != null }
            first.pickChanged(sonnet, first.form.picking!!.memory)
            first.closePicker()
            val typed = first.form.draft
            // O processo morreu: nada do que estava na memória sobra, só o que o sistema guardou.
            server.store.forget()
            val gate = RequestGate().apply { close() }
            server.backend.route("GET", AGENTS_PATH) {
                gate.pass()
                fixture("person-agents")
            }

            val second = newViewModel(savedState)

            assertEquals(typed, second.form.draft)
            gate.open()
            val state = second.until { it.data != null }
            assertEquals(typed, state.form?.draft)
            assertEquals(4, state.templates.size)
        }

    @Test
    fun `back closes the confirmation, then the icons, then the form`() =
        runTest {
            val viewModel = loaded().editing()
            viewModel.toggleIcons()
            viewModel.askRemove()

            viewModel.back()
            assertEquals(false, viewModel.form.confirming)
            assertTrue(viewModel.form.iconsOpen)
            viewModel.back()
            assertEquals(false, viewModel.form.iconsOpen)
            viewModel.back()

            assertNull(viewModel.state.value.form)
        }

    @Test
    fun `removing asks first, and a removal that fails leaves the confirmation open`() =
        runTest {
            server.backend.route("DELETE", agentPath("ag-reviewer"), status(500), status(204).setBody(""))
            val viewModel = loaded().editing()

            viewModel.askRemove()
            viewModel.remove()
            assertEquals(AgentBusy.Removing, viewModel.form.busy)
            viewModel.back()
            assertTrue(viewModel.form.confirming)
            val failed = viewModel.until { it.form?.removeFailed == true }
            assertEquals(true, failed.form?.confirming)
            assertNull(failed.form?.busy)

            viewModel.remove()
            val result = viewModel.until { it.result != null }.result as AgentFormResult.Removed

            assertEquals("Revisor", result.agent.name)
            assertNull(viewModel.state.value.form)
            assertTrue(
                server.store.state.value.data!!
                    .agents
                    .none { it.id == "ag-reviewer" },
            )
        }

    @Test
    fun `another account does not find what the previous one was typing`() =
        runTest {
            server.backend.route("POST", "/auth/logout", status(204).setBody(""))
            val savedState = SavedStateHandle()
            val viewModel = loaded(savedState)
            viewModel.openNew(withModel = false)
            viewModel.setName("Jardim")

            server.graph.sessionRepository.signOut()
            viewModel.until { it.form == null }

            assertNull(newViewModel(savedState).state.value.form)
        }
}
