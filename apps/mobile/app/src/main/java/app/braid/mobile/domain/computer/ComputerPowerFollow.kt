package app.braid.mobile.domain.computer

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

/**
 * Acorda o computador e acompanha até ele ligar (`use-computer-power.ts`). Com [keepAwake] segue renovando o uso enquanto quem
 * chamou não cancela; sem ele termina quando o computador liga, e o prazo de sono conta daí. [retryFirst] tenta na hora o que
 * não tinha ligado, e só vale até a primeira resposta. [onFailure] é uma leitura que não voltou.
 */
suspend fun ComputerRepository.followPower(
    timing: ComputerTiming,
    keepAwake: Boolean,
    retryFirst: Boolean,
    onFailure: () -> Unit = {},
    onPower: (ComputerPower) -> Unit,
) {
    var retry = retryFirst
    while (true) {
        val state =
            try {
                wake(retry)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                onFailure()
                delay(timing.afterErrorMs)
                continue
            }
        retry = false
        onPower(state.toPower())
        when (state) {
            PowerState.Waking -> delay(timing.wakingMs)
            is PowerState.Waiting -> delay(timing.waitingMs)
            PowerState.Running -> if (keepAwake) delay(timing.runningMs) else return
            PowerState.StartFailed, PowerState.Unmanaged -> return
        }
    }
}

fun PowerState.toPower(): ComputerPower =
    when (this) {
        PowerState.Waking -> ComputerPower.Waking
        is PowerState.Waiting -> ComputerPower.Waiting(awake, max)
        PowerState.StartFailed -> ComputerPower.Failed
        PowerState.Running, PowerState.Unmanaged -> ComputerPower.Ready
    }
