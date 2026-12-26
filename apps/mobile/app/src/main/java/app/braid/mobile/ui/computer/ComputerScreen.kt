package app.braid.mobile.ui.computer

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.hairlineColor
import app.braid.mobile.domain.computer.ComputerTexts
import app.braid.mobile.domain.computer.ControlState
import app.braid.mobile.domain.computer.KeyStroke
import app.braid.mobile.domain.computer.ScreenView
import app.braid.mobile.ui.connections.ActionTone
import app.braid.mobile.ui.connections.EditorialActionButton
import app.braid.mobile.ui.taskdetail.DetailTopBar

/** O que a tela pede ao ViewModel. */
data class ComputerActions(
    val onTake: () -> Unit,
    val onRelease: () -> Unit,
    val onRetry: () -> Unit,
    val onPointer: (buttons: Int, x: Int, y: Int) -> Unit,
    val onType: (List<KeyStroke>) -> Unit,
)

/** "Computador" (Configurações > Computador): a tela do computador da própria pessoa, ao vivo, como `ComputerScreen.tsx`. */
@Composable
fun ComputerScreen(
    onBack: () -> Unit,
    viewModel: ComputerViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    BackHandler(onBack = onBack)
    // Fora de vista (outra página ou o app em segundo plano) a conexão cai; girar o aparelho recria a tela e não a derruba.
    val activity = LocalActivity.current
    LifecycleStartEffect(viewModel, activity) {
        viewModel.setVisible(true)
        onStopOrDispose {
            if (activity?.isChangingConfigurations != true) viewModel.setVisible(false)
        }
    }
    ComputerContent(
        state = state,
        onBack = onBack,
        actions =
            ComputerActions(
                onTake = viewModel::take,
                onRelease = viewModel::release,
                onRetry = viewModel::retry,
                onPointer = viewModel::pointer,
                onType = viewModel::type,
            ),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComputerContent(
    state: ComputerUiState,
    onBack: () -> Unit,
    actions: ComputerActions,
) {
    val scheme = MaterialTheme.colorScheme
    val configuration = LocalConfiguration.current
    // Deitado ou com o teclado aberto sobra pouca altura: a imagem fica com ela.
    val compact = configuration.screenWidthDp > configuration.screenHeightDp || WindowInsets.isImeVisible
    var screenView by remember { mutableStateOf<RemoteScreenView?>(null) }
    Column(
        Modifier
            .fillMaxSize()
            .background(scheme.background)
            .windowInsetsPadding(WindowInsets.statusBars)
            .navigationBarsPadding()
            .imePadding()
            .semantics { contentDescription = ComputerTexts.TITLE },
    ) {
        if (!compact) DetailTopBar(title = "CONFIGURAÇÕES", onBack = onBack, backDescription = "Voltar para as configurações")
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = if (compact) 6.dp else 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (!compact) Heading()
            Text(
                text = ComputerTexts.status(state.power, state.view, state.control),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                color = scheme.onSurfaceVariant,
                fontSize = 14.sp,
                lineHeight = 20.sp,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (state.connected) {
                    val viewing = state.control.state == ControlState.Viewing
                    EditorialActionButton(
                        label =
                            when (state.control.state) {
                                ControlState.Viewing -> ComputerTexts.TAKE
                                ControlState.Waiting -> ComputerTexts.CANCEL_TAKE
                                ControlState.Controlling -> ComputerTexts.RELEASE
                            },
                        enabled = true,
                        onClick = if (viewing) actions.onTake else actions.onRelease,
                        tone = if (viewing) ActionTone.PrimarySolid else ActionTone.Neutral,
                    )
                    if (state.input) {
                        EditorialActionButton(
                            label = ComputerTexts.KEYBOARD,
                            enabled = true,
                            onClick = { screenView?.showKeyboard() },
                        )
                    }
                }
                if (state.failed) {
                    EditorialActionButton(label = ComputerTexts.RETRY, enabled = true, onClick = actions.onRetry)
                }
            }
        }
        // A imagem só ocupa a tela ligando e ligada; fora disso a moldura some.
        if (!state.off && (state.view == ScreenView.Connected || state.view == ScreenView.Connecting)) {
            val controlling = state.control.state == ControlState.Controlling
            AndroidView(
                factory = { context ->
                    RemoteScreenView(context, actions.onPointer, actions.onType).also { screenView = it }
                },
                update = { view -> view.show(state.framebuffer, state.revision, state.input) },
                onRelease = { screenView = null },
                modifier =
                    Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 8.dp)
                        .border(if (controlling) 2.dp else 1.dp, if (controlling) scheme.primary else hairlineColor())
                        .padding(2.dp)
                        .clipToBounds()
                        .semantics { contentDescription = "Tela do computador" },
            )
        }
    }
}

@Composable
private fun Heading() {
    val scheme = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = ComputerTexts.EYEBROW.uppercase(),
            color = scheme.onSurfaceVariant,
            fontFamily = BraidMonoFont,
            fontSize = 12.sp,
            lineHeight = 16.sp,
            letterSpacing = 0.1.em,
        )
        Text(
            text = ComputerTexts.TITLE,
            modifier = Modifier.semantics { heading() },
            color = scheme.onBackground,
            style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Normal, lineHeight = 36.sp),
        )
        Text(ComputerTexts.INTRO, color = scheme.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
    }
}
