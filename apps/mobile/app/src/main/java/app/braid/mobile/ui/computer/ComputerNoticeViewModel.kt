package app.braid.mobile.ui.computer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.computer.ComputerPower
import app.braid.mobile.domain.computer.ComputerRepository
import app.braid.mobile.domain.computer.ComputerTiming
import app.braid.mobile.domain.computer.followPower
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * "Tentar de novo" no aviso da conversa, como o `useComputerPower(true, { retryFirst: true })` do web: tenta na hora e
 * acompanha até o computador ligar, sem segurá-lo ligado depois.
 */
@HiltViewModel
class ComputerNoticeViewModel
    @Inject
    constructor(
        private val computer: ComputerRepository,
        private val timing: ComputerTiming,
    ) : ViewModel() {
        private val mutablePower = MutableStateFlow<ComputerPower?>(null)

        /** Nulo enquanto ninguém pediu de novo. */
        val power: StateFlow<ComputerPower?> = mutablePower.asStateFlow()

        private var visible = true
        private var job: Job? = null

        /** O "tentar de novo" que o servidor ainda não respondeu. */
        private var retryPending = false

        fun retry() {
            retryPending = true
            mutablePower.value = ComputerPower.Waking
            follow()
        }

        /** Fora de vista o acompanhamento para, e volta de onde estava. */
        fun setVisible(value: Boolean) {
            if (value == visible) return
            visible = value
            val current = mutablePower.value ?: return
            if (!value) {
                job?.cancel()
            } else if (current != ComputerPower.Ready && current != ComputerPower.Failed) {
                follow()
            }
        }

        private fun follow() {
            job?.cancel()
            job =
                viewModelScope.launch {
                    computer.followPower(
                        timing,
                        keepAwake = false,
                        retryFirst = retryPending,
                        onFailure = {},
                        onPower = {
                            retryPending = false
                            mutablePower.value = it
                        },
                    )
                }
        }
    }
