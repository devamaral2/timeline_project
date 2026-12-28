package app.braid.mobile.ui.taskdetail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.chat.ModelSelector
import app.braid.mobile.domain.chat.ModelSelectorState
import app.braid.mobile.domain.chat.modelName
import app.braid.mobile.domain.chat.providerName
import app.braid.mobile.domain.request.ModelEffort
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.domain.request.ModelSelection
import app.braid.mobile.ui.chat.ProviderMark
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** O que o servidor oferece no modo modelo, para a linha "Modelo" mostrar o nome curto no lugar do id. */
@HiltViewModel
class ModelNamesViewModel
    @Inject
    constructor(
        selector: ModelSelector,
    ) : ViewModel() {
        val selector: StateFlow<ModelSelectorState> = selector.state

        init {
            // Usa o que já foi lido; sem o modo modelo (ou sem rede) a linha fica com o id. Nunca falha.
            viewModelScope.launch { selector.selectionForRequest() }
        }
    }

/** O nome curto do modelo, como no seletor ("Opus 5.5"); sem ele na lista do servidor, o próprio id. */
@Composable
internal fun ModelValue(
    provider: ModelProvider,
    model: String,
    names: ModelNamesViewModel = hiltViewModel(),
) {
    val state by names.selector.collectAsStateWithLifecycle()
    Text(
        // O esforço não entra no nome: `modelName` só olha o provedor e o id.
        text = modelName(state.options, ModelSelection(provider, model, ModelEffort.Medium)),
        color = MaterialTheme.colorScheme.onBackground,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Medium,
        textAlign = TextAlign.End,
    )
}

/** A marca do provedor e o nome dele. */
@Composable
internal fun ProviderValue(
    provider: ModelProvider,
    names: ModelNamesViewModel = hiltViewModel(),
) {
    val state by names.selector.collectAsStateWithLifecycle()
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 20.dp, height = 17.dp).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
            ProviderMark(provider, MaterialTheme.colorScheme.onBackground, fitIn = DpSize(17.dp, 15.dp))
        }
        Text(
            provider.knownLabel ?: providerName(state.options, provider),
            color = MaterialTheme.colorScheme.onBackground,
            fontSize = 14.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
        )
    }
}
