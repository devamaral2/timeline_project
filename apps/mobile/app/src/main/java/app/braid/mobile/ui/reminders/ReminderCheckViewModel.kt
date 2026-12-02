package app.braid.mobile.ui.reminders

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.braid.mobile.domain.reminder.Reminder
import app.braid.mobile.domain.reminder.ReminderAlarms
import app.braid.mobile.domain.reminder.ReminderDelivery
import app.braid.mobile.domain.reminder.ReminderDeliveryStore
import app.braid.mobile.domain.reminder.ReminderDevice
import app.braid.mobile.domain.reminder.ReminderDeviceState
import app.braid.mobile.domain.reminder.ReminderGate
import app.braid.mobile.domain.reminder.ReminderScheduleStore
import app.braid.mobile.domain.reminder.TEST_DELAY
import app.braid.mobile.domain.reminder.testReminder
import app.braid.mobile.domain.time.AppClock
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import javax.inject.Inject

@Immutable
data class ReminderCheckUiState(
    val device: ReminderDeviceState,
    val now: Instant,
    val next: Reminder? = null,
    val last: ReminderDelivery? = null,
    /** Verdadeiro do toque em "Testar" até o lembrete de ensaio chegar. */
    val testing: Boolean = false,
)

/** "Lembretes" em Configurações: o que falta ligar no aparelho, o ensaio e como o último lembrete chegou. */
@HiltViewModel
class ReminderCheckViewModel
    @Inject
    constructor(
        private val device: ReminderDevice,
        private val alarms: ReminderAlarms,
        private val schedule: ReminderScheduleStore,
        private val deliveries: ReminderDeliveryStore,
        private val clock: AppClock,
    ) : ViewModel() {
        private val mutableState = MutableStateFlow(ReminderCheckUiState(device.state(), clock.now()))
        val state: StateFlow<ReminderCheckUiState> = mutableState

        init {
            viewModelScope.launch { deliveries.last.collect { last -> mutableState.update { it.copy(last = last) } } }
        }

        /** Relê tudo: o usuário muda os ajustes fora do app, e a tela chama isto ao voltar. */
        fun refresh() {
            viewModelScope.launch {
                val now = clock.now()
                val next = schedule.read().filter { it.triggerAt.isAfter(now) }.minByOrNull { it.triggerAt }
                mutableState.update { it.copy(device = device.state(), now = now, next = next) }
            }
        }

        fun openSettings(gate: ReminderGate) = device.openSettings(gate)

        /** Agenda um alarme de verdade para daqui a [TEST_DELAY]: dá tempo de bloquear o aparelho ou sair do app. */
        fun test() {
            if (mutableState.value.testing) return
            mutableState.update { it.copy(testing = true) }
            viewModelScope.launch {
                alarms.scheduleTest(testReminder(clock.now()))
                delay(TEST_DELAY.toMillis())
                mutableState.update { it.copy(testing = false) }
            }
        }
    }
