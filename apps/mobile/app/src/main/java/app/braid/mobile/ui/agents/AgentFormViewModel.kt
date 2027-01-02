package app.braid.mobile.ui.agents

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.domain.agents.AgentAccess
import app.braid.mobile.domain.agents.AgentDraft
import app.braid.mobile.domain.agents.AgentField
import app.braid.mobile.domain.agents.AgentPermission
import app.braid.mobile.domain.agents.AgentTemplate
import app.braid.mobile.domain.agents.AgentTexts
import app.braid.mobile.domain.agents.AvailableSkill
import app.braid.mobile.domain.agents.AvailableSkills
import app.braid.mobile.domain.agents.FeatureGroup
import app.braid.mobile.domain.agents.FeatureItem
import app.braid.mobile.domain.agents.FeatureTab
import app.braid.mobile.domain.agents.InstalledSkill
import app.braid.mobile.domain.agents.MAX_SKILL_INSTRUCTIONS
import app.braid.mobile.domain.agents.MAX_SKILL_SOURCE
import app.braid.mobile.domain.agents.NEW_DRAFT
import app.braid.mobile.domain.agents.PersonAgent
import app.braid.mobile.domain.agents.PersonAgentKind
import app.braid.mobile.domain.agents.PersonAgents
import app.braid.mobile.domain.agents.PersonAgentsException
import app.braid.mobile.domain.agents.PersonAgentsStore
import app.braid.mobile.domain.agents.ReadableFile
import app.braid.mobile.domain.agents.ReadingTarget
import app.braid.mobile.domain.agents.SkillInstallation
import app.braid.mobile.domain.agents.SkillState
import app.braid.mobile.domain.agents.SkillText
import app.braid.mobile.domain.agents.SkillTextField
import app.braid.mobile.domain.agents.agentDraft
import app.braid.mobile.domain.agents.createInput
import app.braid.mobile.domain.agents.draftErrors
import app.braid.mobile.domain.agents.installNotice
import app.braid.mobile.domain.agents.limitName
import app.braid.mobile.domain.agents.modelSummary
import app.braid.mobile.domain.agents.pickerKind
import app.braid.mobile.domain.agents.programError
import app.braid.mobile.domain.agents.refusalOf
import app.braid.mobile.domain.agents.skillErrorText
import app.braid.mobile.domain.agents.skillText
import app.braid.mobile.domain.agents.skillTextErrors
import app.braid.mobile.domain.agents.skillTextRefusal
import app.braid.mobile.domain.agents.trimmed
import app.braid.mobile.domain.agents.updateInput
import app.braid.mobile.domain.agents.withAnyProgram
import app.braid.mobile.domain.agents.withInstalled
import app.braid.mobile.domain.agents.withItems
import app.braid.mobile.domain.agents.withPermission
import app.braid.mobile.domain.agents.withProgram
import app.braid.mobile.domain.agents.withTemplate
import app.braid.mobile.domain.agents.withTypedProgram
import app.braid.mobile.domain.agents.writtenText
import app.braid.mobile.domain.chat.ModelPicker
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.domain.session.SessionRepository
import app.braid.mobile.domain.session.SessionState
import app.braid.mobile.ui.picker.EmbeddedPick
import app.braid.mobile.ui.picker.embeddedPick
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import javax.inject.Inject

enum class AgentBusy { Saving, Removing }

/** "O que pode usar" um por um, por cima da ficha. Trocar de aba começa sem o assunto nem a busca da outra. */
data class FeaturesPanel(
    val tab: FeatureTab,
    /** O assunto escolhido, sem o `#`. */
    val tag: String? = null,
    val query: String = "",
    /** Os grupos abertos. */
    val open: Set<FeatureGroup> = emptySet(),
    /** Salvar recusou o programa escrito: o campo dele espera o foco. */
    val programRefused: Boolean = false,
)

/** A falha de uma ação, ao lado de quem a causou: a busca, ou a pasta ou o id da skill. */
data class SkillProblem(
    val at: String,
    val text: String,
)

/** "Instalar skill" (ADR 0097), por cima da ficha: procura num repositório do GitHub, instala, atualiza e remove. */
data class SkillInstaller(
    val source: String = "",
    val found: AvailableSkills? = null,
    /** O que está em andamento: a busca, ou a pasta ou o id da skill. */
    val busy: String? = null,
    val problem: SkillProblem? = null,
    val notice: String = "",
    /** A skill cuja remoção está em pergunta. */
    val removing: String? = null,
)

/** A chave da busca em [SkillInstaller.busy]; uma pasta não tem esse nome. */
internal const val SKILL_SEARCH = "?search"

/** Os arquivos de uma skill ou do agente (ADR 0108), por cima da ficha. Só para ler. */
data class FileReader(
    val target: ReadingTarget,
    /** `null` enquanto não chegam. */
    val files: List<ReadableFile>? = null,
    val failed: Boolean = false,
    /** Os caminhos com o texto à vista. */
    val open: Set<String> = emptySet(),
    /** O markdown como texto bruto, em vez de formatado. */
    val raw: Boolean = false,
)

/** "Criar skill" (ADR 0110), por cima da ficha: escreve uma nova, ou edita e remove uma criada. */
data class SkillWriter(
    /** A skill em edição; `null` cria uma. */
    val skill: InstalledSkill? = null,
    /** O texto da que está em edição, `null` enquanto não chega; o da nova fica em [AgentForm.newSkill]. */
    val edited: SkillText? = null,
    val failed: Boolean = false,
    /** O arquivo pronto no lugar dos campos. */
    val ready: Boolean = false,
    val errors: Map<SkillTextField, String> = emptyMap(),
    /** Conta as recusas: a cada uma o foco vai ao primeiro campo com erro. */
    val refusals: Int = 0,
    val confirming: Boolean = false,
    val busy: AgentBusy? = null,
)

/** A ficha aberta: um rascunho, que só chega ao agente quando é salvo. */
data class AgentForm(
    /** O agente em edição; `null` cria um. */
    val agentId: String?,
    /** O nome guardado de quem está em edição, o do título de remover. */
    val savedName: String,
    /** A ficha aberta de dentro do seletor não tem o bloco "Modelo": o seletor já é a escolha. */
    val withModel: Boolean,
    val draft: AgentDraft,
    val errors: Map<AgentField, String> = emptyMap(),
    /** Conta os salvamentos recusados: a cada um o foco vai ao primeiro campo com erro. */
    val refusals: Int = 0,
    val iconsOpen: Boolean = false,
    /** O painel dos recursos; "Instalar skill", o texto e os arquivos de uma skill abrem por cima dele. */
    val features: FeaturesPanel? = null,
    /** Conta as trocas de ícone, que o redesenham. */
    val drawn: Int = 0,
    val confirming: Boolean = false,
    val busy: AgentBusy? = null,
    val removeFailed: Boolean = false,
    /** O seletor de modelo aberto por cima da ficha. */
    val picking: EmbeddedPick? = null,
    /** "Instalar skill" aberto por cima da ficha. */
    val installer: SkillInstaller? = null,
    /** Os arquivos abertos para ler por cima da ficha. */
    val reader: FileReader? = null,
    /** O texto de uma skill aberto para escrever por cima da ficha. */
    val writer: SkillWriter? = null,
    /** A skill nova que ficou pela metade: voltar para a ficha não a perde. */
    val newSkill: SkillText = SkillText(),
    /** O que acabou de acontecer com uma skill criada. */
    val skillNotice: String = "",
) {
    /** O que está escrito em [writer]; `null` enquanto o da skill em edição não chega. */
    val skillText: SkillText? get() = if (writer?.skill == null) newSkill else writer.edited
}

sealed interface AgentFormResult {
    data class Saved(
        val agent: PersonAgent,
        val created: Boolean,
    ) : AgentFormResult

    data class Removed(
        val agent: PersonAgent,
    ) : AgentFormResult
}

data class AgentFormUiState(
    val form: AgentForm? = null,
    val data: PersonAgents? = null,
    /** As opções do seletor, os favoritos e o que a conversa usa. */
    val picker: ModelPicker? = null,
    /** O que a ficha acabou de fazer, até quem a abriu consumir. */
    val result: AgentFormResult? = null,
) {
    /** Os prontos removidos e os exemplos, só num agente novo. */
    val templates: List<AgentTemplate>
        get() = if (form == null || form.agentId != null || data == null) emptyList() else data.removed + data.examples

    /** O modelo do rascunho como o bloco "Modelo" o diz. */
    val model
        get() =
            modelSummary(
                (form?.draft?.kind ?: PersonAgentKind.Receiver).pickerKind,
                form?.draft?.model,
                picker?.options?.companies.orEmpty(),
            )
}

/** O que fica guardado no sistema: o rascunho sobrevive à tela girada e ao app morto em segundo plano. */
@Serializable
private data class SavedForm(
    val userId: String?,
    val agentId: String?,
    val savedName: String,
    val withModel: Boolean,
    val kind: PersonAgentKind,
    val origin: String?,
    val name: String,
    val icon: String,
    val whenToUse: String,
    val how: String,
    val access: AgentAccess,
    val features: List<String>?,
    val skills: List<String>,
    val programs: List<String>?,
    val typedProgram: String,
    val model: SavedModel?,
    val modelChanged: Boolean,
    val newSkill: SavedSkill? = null,
)

@Serializable
private data class SavedSkill(
    val name: String,
    val description: String,
    val instructions: String,
)

/** Um texto muito acima do limite não cabe no que o sistema guarda. */
private fun SkillText.toSaved() =
    takeIf { it != SkillText() && it.name.length + it.description.length + it.instructions.length <= 2 * MAX_SKILL_INSTRUCTIONS }
        ?.let { SavedSkill(it.name, it.description, it.instructions) }

@Serializable
private data class SavedModel(
    val provider: String,
    val model: String,
    val effort: String,
    val fast: Boolean,
    val ultracode: Boolean,
    val noDataCollection: Boolean = false,
)

private fun ModelSelection.toSaved() = SavedModel(provider.code, model, effort.code, fast, ultracode, noDataCollection)

private fun SavedModel.toSelection(): ModelSelection? {
    val knownProvider = ModelProvider.fromCodeOrNull(provider) ?: return null
    val knownEffort = ModelEffort.fromCodeOrNull(effort) ?: return null
    return ModelSelection(knownProvider, model, knownEffort, fast, ultracode, noDataCollection)
}

private const val SAVED_KEY = "agent-form"

/**
 * A ficha de um agente (spec #509), a mesma na tela Agentes e por cima do seletor: cria, edita e remove. O que a pessoa
 * digita fica no [SavedStateHandle]; o que ela pede no seletor aberto pela ficha só vale ao salvar.
 */
@HiltViewModel
class AgentFormViewModel
    @Inject
    constructor(
        private val savedState: SavedStateHandle,
        private val store: PersonAgentsStore,
        private val models: ModelSelector,
        private val session: SessionRepository,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(AgentFormUiState())
        val state: StateFlow<AgentFormUiState> = mutableState.asStateFlow()

        /** O que a pessoa pediu no seletor nesta abertura (nível, conexão, chaves). */
        private var memory = PickerMemory()

        /** De quem é o rascunho: outra conta não o encontra. */
        private var owner: String? = null
        private var pickerJob: Job? = null
        private var installerJob: Job? = null
        private var readerJob: Job? = null
        private var writerJob: Job? = null

        init {
            restore()
            viewModelScope.launch { store.state.collect { agents -> mutableState.update { it.copy(data = agents.data) } } }
            viewModelScope.launch { models.state.collect { model -> mutableState.update { it.copy(picker = model.picker) } } }
            viewModelScope.launch {
                session.state.collect { current ->
                    val other =
                        when (current) {
                            is SessionState.SignedIn -> owner != null && current.user.userId != owner
                            SessionState.SignedOut -> true
                            SessionState.Unknown -> false
                        }
                    if (other) close()
                }
            }
        }

        fun openNew(withModel: Boolean) = open(AgentForm(agentId = null, savedName = "", withModel, NEW_DRAFT))

        fun openEdit(
            agent: PersonAgent,
            withModel: Boolean,
        ) = open(
            AgentForm(agentId = agent.id, savedName = agent.name, withModel, agentDraft(agent)),
            store.state.value.memory[agent.id] ?: PickerMemory(),
        )

        /** Fecha e descarta o rascunho, sem confirmar. */
        fun close() {
            pickerJob?.cancel()
            installerJob?.cancel()
            readerJob?.cancel()
            writerJob?.cancel()
            savedState.remove<String>(SAVED_KEY)
            mutableState.update { it.copy(form = null) }
        }

        /** O voltar do sistema fecha só a camada de cima: a confirmação, os arquivos, o texto da skill, "Instalar skill", a busca, o painel, a grade, a ficha. */
        fun back() {
            val form = current() ?: return
            when {
                form.busy != null -> Unit
                form.confirming -> set(form.copy(confirming = false))
                form.reader != null -> closeReader()
                // Com a pergunta de remover à vista, desistir fecha só ela: sair daqui perderia o que foi editado.
                form.writer?.let { it.confirming && !it.ready && it.busy == null } == true -> askRemoveWritten(false)
                form.writer != null -> closeWriter()
                form.installer != null -> closeInstaller()
                form.features != null -> if (form.features.query.isEmpty()) closeFeatures() else searchFeatures("")
                form.iconsOpen -> set(form.copy(iconsOpen = false))
                else -> close()
            }
        }

        fun consumeResult() = mutableState.update { it.copy(result = null) }

        fun setName(value: String) = edit(AgentField.Name) { it.copy(name = limitName(value)) }

        fun setWhen(value: String) = edit(AgentField.When) { it.copy(whenToUse = value) }

        fun setHow(value: String) = edit(AgentField.How) { it.copy(how = value) }

        fun setPermission(
            permission: AgentPermission,
            on: Boolean,
        ) = edit { withPermission(it, permission, on) }

        fun openFeatures(tab: FeatureTab) = change { if (it.busy != null) it else it.copy(features = FeaturesPanel(tab), skillNotice = "") }

        fun closeFeatures() = change { it.copy(features = null, skillNotice = "") }

        fun showFeatures(tab: FeatureTab) = features { if (it.tab == tab) it else FeaturesPanel(tab, open = it.open) }

        /** Filtra pelo assunto; o que já está escolhido volta a mostrar tudo. */
        fun toggleTag(tag: String) = features { it.copy(tag = tag.takeIf { _ -> tag != it.tag }) }

        fun searchFeatures(query: String) = features { it.copy(query = query) }

        fun toggleGroup(group: FeatureGroup) = features { it.copy(open = if (group in it.open) it.open - group else it.open + group) }

        /** O campo do programa recusado já tem o foco. */
        fun programFocused() = change { form -> form.copy(features = form.features?.copy(programRefused = false)) }

        private fun features(transform: (FeaturesPanel) -> FeaturesPanel) =
            change { form -> form.copy(features = form.features?.let(transform), skillNotice = "") }

        fun setItems(
            items: List<FeatureItem>,
            on: Boolean,
        ) = edit { withItems(it, items, on) }

        /** Os arquivos da skill de um interruptor. */
        fun openSkillFiles(item: FeatureItem) = read(ReadingTarget.Skill(item.id, item.label))

        /** O `AGENTS.md` do agente, com o que está no rascunho agora. */
        fun openAgentFile() {
            val draft = current()?.draft ?: return
            read(ReadingTarget.Agent(draft.access, draft.name, draft.how))
        }

        fun retryFiles() {
            read(current()?.reader?.target ?: return)
        }

        fun toggleFile(path: String) = reader { it.copy(open = if (path in it.open) it.open - path else it.open + path) }

        /** Um link para outro arquivo da lista o abre; um que já está aberto continua aberto. */
        fun openFile(path: String) = reader { it.copy(open = it.open + path) }

        fun toggleRaw() = reader { it.copy(raw = !it.raw) }

        fun closeReader() {
            readerJob?.cancel()
            change { it.copy(reader = null) }
        }

        private fun reader(transform: (FileReader) -> FileReader) = change { form -> form.copy(reader = form.reader?.let(transform)) }

        /** Abre já, e o arquivo principal vem aberto quando a leitura chega. */
        private fun read(target: ReadingTarget) {
            if (current()?.busy != null) return
            readerJob?.cancel()
            change { it.copy(reader = FileReader(target)) }
            readerJob =
                viewModelScope.launch {
                    try {
                        val files = store.files(target)
                        reader { it.copy(files = files, open = files.take(1).map(ReadableFile::path).toSet()) }
                    } catch (_: PersonAgentsException) {
                        reader { it.copy(failed = true) }
                    }
                }
        }

        /** Escreve uma skill nova, de onde a pessoa parou. */
        fun openNewSkill() = change { if (it.busy != null) it else it.copy(writer = SkillWriter(), skillNotice = "") }

        /** O texto de uma skill criada, pelo interruptor dela. */
        fun openSkill(item: FeatureItem) {
            val skill =
                mutableState.value.data
                    ?.skills
                    ?.firstOrNull { it.id == item.id } ?: return
            if (current()?.busy == null) openSkill(skill)
        }

        fun retrySkill() {
            openSkill(current()?.writer?.skill ?: return)
        }

        private fun openSkill(skill: InstalledSkill) {
            writerJob?.cancel()
            change { it.copy(writer = SkillWriter(skill), skillNotice = "") }
            writerJob =
                viewModelScope.launch {
                    try {
                        val files = store.files(ReadingTarget.Skill(skill.id, skill.name))
                        writer { it.copy(edited = writtenText(skill, files)) }
                    } catch (_: PersonAgentsException) {
                        writer { it.copy(failed = true) }
                    }
                }
        }

        /** Do arquivo pronto volta aos campos, e deles à ficha: a mudança que não foi salva se perde, a skill nova não. */
        fun closeWriter() {
            val writer = current()?.writer ?: return
            when {
                writer.busy != null -> Unit
                writer.ready -> toggleReadySkill()
                else -> {
                    writerJob?.cancel()
                    change { it.copy(writer = null) }
                }
            }
        }

        fun toggleReadySkill() = writer { it.copy(ready = !it.ready) }

        fun setSkillName(value: String) = typeSkill(SkillTextField.Name) { it.copy(name = value) }

        fun setSkillDescription(value: String) = typeSkill(SkillTextField.Description) { it.copy(description = value) }

        fun setSkillInstructions(value: String) = typeSkill(SkillTextField.Instructions) { it.copy(instructions = value) }

        /** Uma troca num campo da skill; o erro do campo some. */
        private fun typeSkill(
            field: SkillTextField,
            transform: (SkillText) -> SkillText,
        ) = change { form ->
            val writer = form.writer ?: return@change form
            val clean = writer.copy(errors = writer.errors - field)
            if (writer.skill == null) {
                form.copy(writer = clean, newSkill = transform(form.newSkill))
            } else {
                form.copy(writer = clean.copy(edited = writer.edited?.let(transform)))
            }
        }

        /** Guarda o texto: a skill nova já entra ligada no rascunho, e a mudança de uma criada vale na hora em todos os agentes. */
        fun saveSkill() {
            val form = current() ?: return
            val text = form.skillText ?: return
            if (form.writer?.busy != null) return
            val editing = form.writer?.skill
            val skills =
                mutableState.value.data
                    ?.skills
                    .orEmpty()
            val problems = skillTextErrors(text, editing?.id, skills)
            if (problems.isNotEmpty()) return refuseSkill(problems)
            writing(AgentBusy.Saving, { skillTextRefusal(it.code, text.name) }) {
                val saved = store.writeSkill(editing?.id, skillText(text))
                change {
                    if (editing != null) return@change it.copy(writer = null, skillNotice = AgentTexts.skillEdited(saved.name))
                    it.copy(
                        writer = null,
                        newSkill = SkillText(),
                        draft = withInstalled(it.draft, SkillInstallation(saved, skippedFiles = 0), SkillState.New),
                        skillNotice = AgentTexts.skillCreated(saved.name),
                    )
                }
            }
        }

        /** Pergunta antes de remover a skill em edição, ou desiste da pergunta. */
        fun askRemoveWritten(asking: Boolean) = writer { it.copy(confirming = asking) }

        fun removeWritten() {
            val skill = current()?.writer?.skill ?: return
            writing(AgentBusy.Removing, { mapOf(SkillTextField.Form to skillErrorText(it.code)) }) {
                store.removeSkill(skill.id)
                // Aberta de uma busca, ela já não está na lista: o painel volta para as skills.
                change {
                    val features = it.features?.let { panel -> FeaturesPanel(FeatureTab.Skills, open = panel.open) }
                    it.copy(writer = null, features = features, skillNotice = AgentTexts.skillRemoved(skill.name))
                }
            }
        }

        /** O campo com erro precisa estar à vista para receber o foco. */
        private fun refuseSkill(errors: Map<SkillTextField, String>) =
            writer { writer ->
                val inField = errors.keys.any { it != SkillTextField.Form }
                writer.copy(errors = errors, refusals = writer.refusals + 1, ready = writer.ready && !inField)
            }

        /** Uma gravação de cada vez, e a tela espera por ela. */
        private fun writing(
            busy: AgentBusy,
            refusal: (PersonAgentsException) -> Map<SkillTextField, String>,
            action: suspend () -> Unit,
        ) {
            val open = current()?.writer ?: return
            if (open.busy != null) return
            writer { it.copy(busy = busy, errors = emptyMap()) }
            writerJob =
                viewModelScope.launch {
                    try {
                        action()
                    } catch (failure: PersonAgentsException) {
                        writer { it.copy(busy = null) }
                        refuseSkill(failure.userText?.let { mapOf(SkillTextField.Form to it) } ?: refusal(failure))
                    }
                }
        }

        private fun writer(transform: (SkillWriter) -> SkillWriter) = change { form -> form.copy(writer = form.writer?.let(transform)) }

        fun openInstaller() = change { if (it.busy != null) it else it.copy(installer = SkillInstaller(), skillNotice = "") }

        /** O que já foi pedido segue no servidor; a skill que terminar de instalar entra na lista, sem ligar. */
        fun closeInstaller() {
            installerJob?.cancel()
            change { it.copy(installer = null) }
        }

        fun typeSkillSource(value: String) = installer { it.copy(source = value.take(MAX_SKILL_SOURCE)) }

        fun searchSkills(source: String) =
            installing(SKILL_SEARCH) {
                installer { it.copy(source = source, found = null) }
                val found = store.availableSkills(source.trimmed())
                installer { it.copy(found = found) }
            }

        fun installSkill(skill: AvailableSkill) {
            val found = current()?.installer?.found ?: return
            installing(skill.path) {
                val installation = store.installSkill(found.source, found.commit, skill.path)
                change { it.copy(draft = withInstalled(it.draft, installation, skill.state)) }
                installer {
                    it
                        .withState(SkillState.Installed) { entry -> entry.path == skill.path }
                        .copy(notice = installNotice(requireNotNull(current()).draft.access, installation, skill.state))
                }
            }
        }

        /** Pergunta antes de remover, ou desiste da pergunta. */
        fun askRemoveSkill(id: String?) = installer { it.copy(removing = id) }

        fun removeSkill(skill: InstalledSkill) =
            installing(skill.id) {
                store.removeSkill(skill.id)
                installer {
                    it
                        .withState(SkillState.New) { entry -> it.found?.source == skill.source && entry.name == skill.name }
                        .copy(removing = null, notice = AgentTexts.skillRemoved(skill.name))
                }
            }

        private fun SkillInstaller.withState(
            state: SkillState,
            matches: (AvailableSkill) -> Boolean,
        ) = copy(found = found?.let { all -> all.copy(skills = all.skills.map { if (matches(it)) it.copy(state = state) else it }) })

        private fun installer(transform: (SkillInstaller) -> SkillInstaller) =
            change { form -> form.copy(installer = form.installer?.let(transform)) }

        /** Uma coisa de cada vez; a falha aparece ao lado de quem a causou. */
        private fun installing(
            key: String,
            action: suspend () -> Unit,
        ) {
            val open = current()?.installer ?: return
            if (open.busy != null) return
            installer { it.copy(busy = key, problem = null, notice = "") }
            installerJob =
                viewModelScope.launch {
                    try {
                        action()
                    } catch (failure: PersonAgentsException) {
                        installer { it.copy(problem = SkillProblem(key, skillErrorText(failure.code))) }
                    }
                    installer { it.copy(busy = null) }
                }
        }

        fun setAnyProgram(any: Boolean) = edit(AgentField.Program) { withAnyProgram(it, any) }

        fun setProgram(
            name: String,
            on: Boolean,
        ) = edit { withProgram(it, name, on) }

        fun typeProgram(value: String) = edit(AgentField.Program) { it.copy(typedProgram = value) }

        /** Acrescenta o programa escrito, ou diz por que não. */
        fun addProgram() =
            change { form ->
                val error = programError(form.draft)
                if (error == null) {
                    form.copy(draft = withTypedProgram(form.draft), errors = form.errors - AgentField.Program)
                } else {
                    form.copy(errors = form.errors + (AgentField.Program to error))
                }
            }

        fun toggleIcons() = change { it.copy(iconsOpen = !it.iconsOpen) }

        fun setIcon(icon: String) = change { it.copy(draft = it.draft.copy(icon = icon), iconsOpen = false, drawn = it.drawn + 1) }

        /** Um exemplo ou um pronto removido preenche a ficha e limpa os erros. */
        fun applyTemplate(template: AgentTemplate) =
            change {
                val providers =
                    mutableState.value.data
                        ?.privateProviders
                        .orEmpty()
                it.copy(draft = withTemplate(it.draft, template, providers), errors = emptyMap(), drawn = it.drawn + 1)
            }

        /** Abre o seletor por cima da ficha; sem opções (nenhum provedor, ou a leitura falhou), diz por quê ao lado do modelo. */
        fun openPicker() {
            val form = current() ?: return
            if (form.busy != null || pickerJob?.isActive == true) return
            set(form.copy(errors = form.errors - AgentField.Model))
            pickerJob =
                viewModelScope.launch {
                    if (models.state.value.picker == null) models.load()
                    val companies =
                        models.state.value.picker
                            ?.options
                            ?.companies
                    change {
                        if (companies == null) {
                            it.copy(errors = it.errors + (AgentField.Model to AgentTexts.MODELS_UNAVAILABLE))
                        } else {
                            it.copy(picking = embeddedPick(it.draft.model, companies, memory))
                        }
                    }
                }
        }

        fun pickChanged(
            asked: ModelSelection?,
            memory: PickerMemory,
        ) = change { it.copy(picking = it.picking?.choose(asked, memory)) }

        fun closePicker() {
            val form = current() ?: return
            val pick = form.picking ?: return
            if (!pick.changed) return set(form.copy(picking = null))
            memory = pick.kept()
            val companies =
                models.state.value.picker
                    ?.options
                    ?.companies
                    .orEmpty()
            set(
                form.copy(
                    picking = null,
                    draft = form.draft.copy(model = pick.model(companies), modelChanged = true),
                    errors = form.errors - AgentField.Model,
                ),
            )
        }

        /** O favorito vale no seletor inteiro. */
        fun toggleFavorite(modelId: String) {
            viewModelScope.launch { models.toggleFavorite(modelId) }
        }

        fun submit() {
            val form = current() ?: return
            if (form.busy != null) return
            val agents =
                mutableState.value.data
                    ?.agents
                    .orEmpty()
            val problems = draftErrors(form.draft, form.agentId, agents)
            if (problems.isNotEmpty()) {
                // O campo do programa está no painel: a recusa o abre ali, a não ser que outro campo, na ficha, venha antes.
                val features =
                    FeaturesPanel(FeatureTab.Tools, open = setOf(FeatureGroup.Computer), programRefused = true)
                        .takeIf { AgentField.entries.first { field -> field in problems } == AgentField.Program }
                return set(form.copy(errors = problems, refusals = form.refusals + 1, features = features))
            }
            set(form.copy(errors = emptyMap(), busy = AgentBusy.Saving))
            viewModelScope.launch {
                try {
                    val id = form.agentId
                    val saved =
                        if (id == null) store.create(createInput(form.draft)) else store.save(id, updateInput(form.draft))
                    store.remember(saved.id, memory)
                    close()
                    mutableState.update { it.copy(result = AgentFormResult.Saved(saved, created = id == null)) }
                } catch (failure: PersonAgentsException) {
                    change {
                        val refusal = refusalOf(failure.code)
                        val errors =
                            if (refusal != null) {
                                mapOf(refusal.field to refusal.text)
                            } else {
                                mapOf(AgentField.Form to (failure.userText ?: AgentTexts.SAVE_FAILED))
                            }
                        it.copy(busy = null, errors = errors, refusals = it.refusals + 1)
                    }
                }
            }
        }

        fun askRemove() = change { if (it.agentId == null) it else it.copy(confirming = true, removeFailed = false) }

        fun cancelRemove() = change { if (it.busy != null) it else it.copy(confirming = false) }

        fun remove() {
            val form = current() ?: return
            if (form.busy != null) return
            val agent =
                mutableState.value.data
                    ?.agents
                    ?.firstOrNull { it.id == form.agentId } ?: return
            set(form.copy(busy = AgentBusy.Removing, removeFailed = false))
            viewModelScope.launch {
                try {
                    store.remove(agent.id)
                    close()
                    mutableState.update { it.copy(result = AgentFormResult.Removed(agent)) }
                } catch (_: PersonAgentsException) {
                    change { it.copy(busy = null, removeFailed = true) }
                }
            }
        }

        private fun current() = mutableState.value.form

        private fun open(
            form: AgentForm,
            remembered: PickerMemory = PickerMemory(),
        ) {
            pickerJob?.cancel()
            installerJob?.cancel()
            readerJob?.cancel()
            writerJob?.cancel()
            memory = remembered
            owner = (session.state.value as? SessionState.SignedIn)?.user?.userId
            set(form)
            mutableState.update { it.copy(result = null) }
            prepare(form)
        }

        /** O que a ficha precisa ler: a lista (exemplos e nomes em uso) e, com o bloco "Modelo", as opções. */
        private fun prepare(form: AgentForm) {
            if (store.state.value.data == null) store.load()
            if (form.withModel) viewModelScope.launch { models.load() }
        }

        private fun change(transform: (AgentForm) -> AgentForm) {
            val form = current() ?: return
            set(transform(form))
        }

        /** Uma troca num campo do rascunho; o erro do campo some. */
        private fun edit(
            field: AgentField? = null,
            transform: (AgentDraft) -> AgentDraft,
        ) = change { it.copy(draft = transform(it.draft), errors = if (field == null) it.errors else it.errors - field) }

        private fun set(form: AgentForm) {
            mutableState.update { it.copy(form = form) }
            val draft = form.draft
            val saved =
                SavedForm(
                    userId = owner,
                    agentId = form.agentId,
                    savedName = form.savedName,
                    withModel = form.withModel,
                    kind = draft.kind,
                    origin = draft.origin,
                    name = draft.name,
                    icon = draft.icon,
                    whenToUse = draft.whenToUse,
                    how = draft.how,
                    access = draft.access,
                    features = draft.features,
                    skills = draft.skills,
                    programs = draft.programs,
                    typedProgram = draft.typedProgram,
                    model = draft.model?.toSaved(),
                    modelChanged = draft.modelChanged,
                    newSkill = form.newSkill.toSaved(),
                )
            savedState[SAVED_KEY] = BraidJson.encodeToString(SavedForm.serializer(), saved)
        }

        private fun restore() {
            val text = savedState.get<String>(SAVED_KEY) ?: return
            val saved = runCatching { BraidJson.decodeFromString(SavedForm.serializer(), text) }.getOrNull() ?: return
            val userId = (session.state.value as? SessionState.SignedIn)?.user?.userId
            if (userId != null && saved.userId != userId) {
                savedState.remove<String>(SAVED_KEY)
                return
            }
            owner = saved.userId
            val draft =
                AgentDraft(
                    kind = saved.kind,
                    origin = saved.origin,
                    name = saved.name,
                    icon = saved.icon,
                    whenToUse = saved.whenToUse,
                    how = saved.how,
                    access = saved.access,
                    features = saved.features,
                    skills = saved.skills,
                    programs = saved.programs,
                    typedProgram = saved.typedProgram,
                    model = saved.model?.toSelection(),
                    modelChanged = saved.modelChanged,
                )
            val newSkill = saved.newSkill?.let { SkillText(it.name, it.description, it.instructions) } ?: SkillText()
            val form = AgentForm(saved.agentId, saved.savedName, saved.withModel, draft, newSkill = newSkill)
            mutableState.value = AgentFormUiState(form = form)
            prepare(form)
        }
    }
