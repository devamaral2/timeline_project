package app.braid.mobile.ui.picker

import androidx.compose.runtime.Composable
import app.braid.mobile.domain.chat.ModelPicker
import app.braid.mobile.domain.chat.PickerMemory
import app.braid.mobile.domain.chat.PickerTarget
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection

/**
 * O seletor preso a um alvo, sem o menu dos agentes, por cima de quem pede um modelo (a ficha de um agente, o Roteador, o modelo padrão). Não
 * grava: quem o abriu guarda o [EmbeddedPick] e o usa ao fechar.
 */
@Composable
internal fun EmbeddedModelPicker(
    key: String,
    target: PickerTarget,
    pick: EmbeddedPick,
    picker: ModelPicker,
    privateProviders: List<ModelProvider>,
    onChange: (ModelSelection?, PickerMemory) -> Unit,
    onToggleFavorite: (String) -> Unit,
    onAddProvider: (() -> Unit)?,
    onClose: () -> Unit,
) {
    ModelPickerSheet(
        target = SheetTarget(key, target),
        options = picker.options,
        privateProviders = privateProviders,
        asked = pick.asked,
        memory = pick.memory,
        conversation = picker.effective,
        favorites = picker.favorites,
        error = null,
        menu = null,
        computerChosen = null,
        onPickComputer = null,
        onChange = onChange,
        onToggleFavorite = onToggleFavorite,
        onAddProvider = onAddProvider,
        onClose = onClose,
    )
}
