package app.braid.mobile.ui.aiedit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.domain.chat.ModelSelectorStatus
import app.braid.mobile.domain.chat.modelWaiting
import app.braid.mobile.domain.request.EditEntityType
import app.braid.mobile.domain.request.chatOffText
import app.braid.mobile.domain.request.editFieldLabel
import app.braid.mobile.domain.request.editPlaceholder
import app.braid.mobile.domain.request.editSectionLabel
import app.braid.mobile.domain.request.isModelCommand
import app.braid.mobile.ui.chat.HermesFieldLayout
import app.braid.mobile.ui.chat.ModelActions
import app.braid.mobile.ui.chat.ModelSettingsLink
import app.braid.mobile.ui.chat.ModelSheet

/**
 * A barra de edição por IA no pé de um detalhe (ADR 0006): o que se escreve edita a entidade aberta ([entityType] e
 * [entityId]); quando o pedido termina e mexe em algo, [onEdited] manda a tela reler a entidade. [disabledReason] desliga
 * a barra e diz por quê. Com as opções do servidor lidas, o campo tem a escolha de modelo do chat (ADR 0019): aberta, a
 * folha sobe por cima da tela inteira; o X, tocar no fundo ou o voltar do sistema a fecha.
 *
 * O desenho é a pílula do canvas "Input do detalhe da entidade": o robô sem disco nem cor e uma linha com o texto, a onda
 * e a seta, sem nada do modelo à vista. Enviar `/model` abre a folha da escolha, em vez de
 * virar pedido. O campo não repete o registro aberto: a tela já o mostra.
 */
@Composable
fun EntityEditBar(
    entityType: EditEntityType,
    entityId: String,
    onEdited: () -> Unit,
    modifier: Modifier = Modifier,
    disabledReason: String? = null,
    /** O atalho para "Provedores", no aviso do `/model` sem provedor. */
    onOpenModels: (() -> Unit)? = null,
    viewModel: EntityEditViewModel =
        hiltViewModel<EntityEditViewModel, EntityEditViewModel.Factory>(key = "${entityType.code}:$entityId") {
            it.create(entityType, entityId)
        },
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val reload by rememberUpdatedState(onEdited)
    LaunchedEffect(viewModel) { viewModel.edited.collect { reload() } }
    // Fora de vista o microfone desliga e o acompanhamento do pedido espera.
    LifecycleResumeEffect(viewModel) {
        viewModel.setVisible(true)
        onPauseOrDispose { viewModel.setVisible(false) }
    }
    // A resposta do sistema volta ao ViewModel, que liga a escuta ou explica.
    MicrophonePermissionEffect(state.voice.askPermission, viewModel::microphoneResult)
    val locked = state.busy || disabledReason != null

    // O seletor de modelo: quem guarda que ele foi pedido é a barra, como o chat.
    val picker = state.picker
    var pickerAsked by rememberSaveable { mutableStateOf(false) }
    // O `/model` enviado: o aviso de quem não tem provedor vale também quando isso só se sabe depois.
    var modelCommandSent by rememberSaveable { mutableStateOf(false) }
    val pickerOpen = pickerAsked && picker != null
    val modelOff = state.modelStatus == ModelSelectorStatus.Off
    val modelWaiting = modelWaiting(pickerAsked, picker != null, state.modelStatus)
    // Sem provedor não há folha: o pedido dela não fica guardado.
    LaunchedEffect(modelOff) { if (modelOff) pickerAsked = false }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(pickerOpen) {
        if (pickerOpen) {
            focusManager.clearFocus()
            keyboard?.hide()
        }
    }

    Box(modifier.fillMaxWidth()) {
        if (picker != null) {
            ModelSheet(
                picker = picker,
                open = pickerOpen,
                actions = ModelActions(viewModel::choose, viewModel::toggleFavorite, onAddProvider = onOpenModels),
                onClose = { pickerAsked = false },
            )
        }
        Column(
            Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.background)
                .imePadding()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp),
        ) {
            if (modelCommandSent && modelOff) {
                Column(Modifier.padding(start = 6.dp, bottom = 8.dp).semantics { liveRegion = LiveRegionMode.Assertive }) {
                    Text(
                        text = chatOffText(state.freeUsage),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontSize = 13.sp,
                        lineHeight = 20.sp,
                    )
                    onOpenModels?.let { ModelSettingsLink(it) }
                }
            }
            AiEditBar(
                model =
                    AiEditBarModel(
                        draft = state.draft,
                        placeholder = editPlaceholder(entityType),
                        fieldLabel = editFieldLabel(entityType),
                        statusText = state.statusText,
                        context = null,
                        locked = locked,
                        canSend = !locked && state.draft.isNotBlank(),
                        busy = state.busy,
                        canDismiss = state.canDismiss,
                        message = state.message,
                        failed = state.failed,
                        steps = state.request?.steps.orEmpty(),
                        reason = disabledReason ?: modelWaiting,
                        voice = state.voice,
                        sectionLabel = editSectionLabel(entityType),
                    ),
                actions =
                    AiEditBarActions(
                        onDraftChange = {
                            // Quem voltou a escrever seguiu adiante: a folha que ainda esperava a lista não abre por cima.
                            if (it.isNotEmpty() && modelWaiting != null) pickerAsked = false
                            viewModel.onDraftChange(it)
                        },
                        onSend = {
                            // `/model` abre a folha da escolha do modelo, em vez de virar pedido; sem provedor, diz o que falta.
                            if (isModelCommand(state.draft)) {
                                viewModel.onDraftChange("")
                                modelCommandSent = true
                                if (!modelOff) {
                                    pickerAsked = true
                                    if (picker == null) viewModel.loadModels()
                                }
                            } else {
                                viewModel.submit()
                            }
                        },
                        onDismiss = viewModel::dismiss,
                        onToggleVoice = viewModel::toggleVoice,
                    ),
                layout = HermesFieldLayout.Pill,
            )
        }
    }
}
