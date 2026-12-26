package app.braid.mobile.ui.picker

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.machines.MachineList
import app.braid.mobile.domain.machines.MachinesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Os computadores da pessoa, para a aba "Computador" do seletor (ticket #533), como o `use-computer-picker.ts` do web.
 * Lê uma vez a cada abertura do seletor. Se a leitura falha (rede, sessão), o seletor segue sem a aba: os modelos do computador
 * são informação (e, na conversa, uma escolha a mais), e o resto da folha não depende deles.
 */
@HiltViewModel
class ComputerPickerViewModel
    @Inject
    constructor(
        private val repository: MachinesRepository,
    ) : ViewModel() {
        private val mutableRead = MutableStateFlow<MachineList?>(null)

        /**
         * Os computadores da pessoa e o catálogo, como a última abertura os leu; `null` sem leitura. A aba do seletor se monta daqui
         * (`computerPickerGroup`), na conversa ou fora dela, sem ler de novo ao trocar de alvo.
         */
        val read: StateFlow<MachineList?> = mutableRead.asStateFlow()

        /** Sobe a cada abertura: uma leitura de uma abertura que já fechou não põe a aba na seguinte. */
        private var round = 0

        /** O seletor abriu: a aba da abertura anterior sai e a de agora vem da leitura. */
        fun load() {
            val started = ++round
            mutableRead.value = null
            viewModelScope.launch {
                try {
                    val answer = repository.list()
                    if (started == round) mutableRead.value = answer
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Sem a aba; o resto do seletor não muda.
                }
            }
        }
    }
