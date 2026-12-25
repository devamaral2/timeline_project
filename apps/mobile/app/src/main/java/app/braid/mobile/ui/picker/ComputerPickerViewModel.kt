package app.braid.mobile.ui.picker

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.machines.Machine
import app.braid.mobile.domain.machines.MachinesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Os computadores da pessoa, para o grupo "No seu computador" do seletor (ticket #533), como o `use-computer-picker.ts` do web.
 * Lê uma vez a cada abertura do seletor. Se a leitura falha (rede, sessão), o seletor segue sem o grupo: os modelos do computador
 * são informação (e, na conversa, uma escolha a mais), e o resto da folha não depende deles.
 */
@HiltViewModel
class ComputerPickerViewModel
    @Inject
    constructor(
        private val repository: MachinesRepository,
    ) : ViewModel() {
        private val mutableMachines = MutableStateFlow<List<Machine>>(emptyList())

        /**
         * Os computadores da pessoa, como a última abertura os leu; vazia sem leitura. O grupo do seletor se monta daqui
         * (`computerPickerGroup`), na conversa ou fora dela, sem ler de novo ao trocar de alvo.
         */
        val machines: StateFlow<List<Machine>> = mutableMachines.asStateFlow()

        /** Sobe a cada abertura: uma leitura de uma abertura que já fechou não põe o grupo na seguinte. */
        private var round = 0

        /** O seletor abriu: o grupo da abertura anterior sai e o de agora vem da leitura. */
        fun load() {
            val started = ++round
            mutableMachines.value = emptyList()
            viewModelScope.launch {
                try {
                    val read = repository.list().machines
                    if (started == round) mutableMachines.value = read
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Sem o grupo; o resto do seletor não muda.
                }
            }
        }
    }
