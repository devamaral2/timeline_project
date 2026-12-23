package app.braid.mobile.support

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job

private const val STOP_TIMEOUT_NANOS = 10_000_000_000L

/**
 * Termina o ViewModel de um teste e espera as corrotinas dele acabarem de verdade, antes de o `Main` de teste ser solto e
 * o servidor fechado. Sem isso, uma leitura ainda em voo termina depois do `resetMain` e tenta o `Looper` do Android, que
 * nos testes de unidade não existe: o erro sobe numa thread de rede e o teste que estiver rodando então é quem falha.
 */
fun ViewModel.stopAndJoin() {
    val job = viewModelScope.coroutineContext[Job] ?: return
    job.cancel()
    val deadline = System.nanoTime() + STOP_TIMEOUT_NANOS
    while (!job.isCompleted) {
        // O cancelamento termina na thread do Main, que é esta: a fila dela precisa andar.
        runTestMainQueue()
        check(System.nanoTime() < deadline) { "O ViewModel não terminou." }
        Thread.sleep(1)
    }
}
