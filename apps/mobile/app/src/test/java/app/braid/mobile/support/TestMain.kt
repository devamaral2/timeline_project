package app.braid.mobile.support

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.InternalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.TestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlin.coroutines.CoroutineContext
import kotlin.time.Duration
import kotlin.time.Duration.Companion.seconds

/**
 * O `Dispatchers.Main` dos testes de ViewModel, como o `Main.immediate` do aparelho: uma thread só, a do teste. O que já
 * está nela roda na hora; o que volta da rede ou do disco entra na fila dela e só roda quando o teste suspende.
 *
 * Com um `Unconfined` no lugar, o ViewModel continua na thread do OkHttp ao mesmo tempo que o teste, e o teste vê o meio de
 * um bloco que no aparelho ninguém vê: publicar `saving = false` e só depois liberar o `busy` faz um segundo Salvar ser
 * ignorado, e a espera por ele não acaba nunca.
 *
 * Quem usa [setTestMain] chama o [runTest] daqui, que anda no mesmo relógio virtual.
 */
@OptIn(InternalCoroutinesApi::class)
private class TestMainDispatcher(
    val queue: TestDispatcher,
    private val thread: Thread = Thread.currentThread(),
) : CoroutineDispatcher(),
    Delay by (queue as Delay) {
    override fun isDispatchNeeded(context: CoroutineContext): Boolean = Thread.currentThread() !== thread

    override fun dispatch(
        context: CoroutineContext,
        block: Runnable,
    ) = queue.dispatch(context, block)
}

private var scheduler: TestCoroutineScheduler? = null

/** No `@Before`, na thread que vai rodar o teste. */
@OptIn(ExperimentalCoroutinesApi::class)
fun setTestMain() {
    val queue = StandardTestDispatcher(TestCoroutineScheduler().also { scheduler = it })
    Dispatchers.setMain(TestMainDispatcher(queue))
}

@OptIn(ExperimentalCoroutinesApi::class)
fun resetTestMain() {
    Dispatchers.resetMain()
    scheduler = null
}

/** Roda o que está na fila do [setTestMain] sem avançar o relógio; sem ele, não faz nada. */
@OptIn(ExperimentalCoroutinesApi::class)
fun runTestMainQueue() {
    scheduler?.runCurrent()
}

fun runTest(
    timeout: Duration = 60.seconds,
    testBody: suspend TestScope.() -> Unit,
) = kotlinx.coroutines.test.runTest(checkNotNull(scheduler) { "Falta o setTestMain no @Before." }, timeout, testBody)
