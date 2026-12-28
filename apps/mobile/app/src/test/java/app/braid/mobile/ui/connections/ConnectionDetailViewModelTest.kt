package app.braid.mobile.ui.connections

import androidx.lifecycle.SavedStateHandle
import app.braid.mobile.data.connections.ConnectionsApi
import app.braid.mobile.data.connections.DefaultConnectionsRepository
import app.braid.mobile.domain.connections.ChatSupportStatus
import app.braid.mobile.domain.connections.ConnectionStatus
import app.braid.mobile.domain.connections.GuideStatus
import app.braid.mobile.domain.connections.ServiceKeyTexts
import app.braid.mobile.domain.connections.ToolAccess
import app.braid.mobile.support.Fixtures
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import app.braid.mobile.support.resetTestMain
import app.braid.mobile.support.runTest
import app.braid.mobile.support.setTestMain
import app.braid.mobile.support.stopAndJoin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.time.ZoneOffset
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

private const val CONNECTIONS_PATH = "/api/ai/connections"
private const val DETAIL_GMAIL_PATH = "/api/ai/connections/toolkits/gmail"
private const val REFRESH_GMAIL_PATH = "/api/ai/connections/toolkits/gmail/guide/refresh"
private const val DETAIL_GITHUB_PATH = "/api/ai/connections/toolkits/github"
private const val REFRESH_GITHUB_PATH = "/api/ai/connections/toolkits/github/guide/refresh"
private const val DETAIL_NOTION_PATH = "/api/ai/connections/toolkits/notion"
private const val DETAIL_EXA_PATH = "/api/ai/connections/toolkits/exa"

/**
 * Detalhe de uma conexão do Composio (`GET /api/ai/connections/toolkits/{slug}`,
 * `POST /api/ai/connections/toolkits/{slug}/guide/refresh`, Connect Link e desconexão) contra
 * `MockWebServer` servindo fixtures geradas dos contratos.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConnectionDetailViewModelTest {
    private lateinit var backend: TestBackend
    private lateinit var graph: TestGraph
    private val created = mutableListOf<ConnectionDetailViewModel>()

    @Before
    fun setUp() {
        setTestMain()
        backend = TestBackend()
        graph = TestGraph(backend)
    }

    @After
    fun tearDown() {
        created.forEach { it.stopAndJoin() }
        backend.close()
        resetTestMain()
    }

    private fun newViewModel(slug: String = "gmail"): ConnectionDetailViewModel =
        ConnectionDetailViewModel(
            SavedStateHandle(mapOf("slug" to slug)),
            DefaultConnectionsRepository(graph.apis.create(ConnectionsApi::class.java)),
        ).also(created::add)

    private suspend fun ConnectionDetailViewModel.settled(): ConnectionDetailUiState =
        state.first { it.phase != ConnectionDetailPhase.Loading }

    private fun reads(path: String): Int = backend.requestsTo("GET", path).size

    private suspend fun awaitReads(
        path: String,
        count: Int,
    ) = withContext(Dispatchers.Default) { withTimeout(5_000) { while (reads(path) < count) delay(5) } }

    @Test
    fun `without the person's Composio key the detail says so, and reads again once there is one`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH, status(409))
            val viewModel = newViewModel("gmail")

            val missing = viewModel.settled()
            assertEquals(ConnectionDetailPhase.KeyMissing, missing.phase)
            assertNull(missing.detail)

            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-generating"))
            viewModel.refresh()

            val ready = viewModel.state.first { it.phase == ConnectionDetailPhase.Ready }
            assertEquals("gmail", ready.detail?.slug)
        }

    @Test
    fun `loads toolkit detail with accounts, docs, tools and generating guide`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-generating"))
            val viewModel = newViewModel("gmail")

            val ready = viewModel.settled()

            assertEquals(ConnectionDetailPhase.Ready, ready.phase)
            val detail = requireNotNull(ready.detail)
            assertEquals("gmail", detail.slug)
            assertEquals("Gmail", detail.name)
            assertEquals(listOf("Email", "Productivity"), detail.categories)
            assertEquals(listOf("OAUTH2"), detail.authSchemes)
            assertEquals("https://docs.composio.dev/docs/mcp", detail.docs.composioMcpUrl)
            assertEquals("https://docs.composio.dev/toolkits/gmail", detail.docs.composioToolkitUrl)
            assertEquals("https://mail.google.com", detail.docs.serviceAppUrl)
            assertEquals(ChatSupportStatus.Enabled, detail.chatSupport.status)
            assertEquals("/email", detail.chatSupport.command)
            assertEquals("Ativo no chat via /email", detail.chatSupport.label)
            assertEquals(1, detail.accounts.size)
            assertEquals("ca_gmail", detail.accounts.single().id)
            assertEquals(ConnectionStatus.Active, detail.accounts.single().status)
            assertEquals(4, detail.tools.size)
            assertEquals(GuideStatus.Generating, detail.guide.status)
            assertNull(detail.guide.content)
        }

    @Test
    fun `polls every 2 seconds while guide is generating and visible, then stops when ready`() =
        runTest {
            backend.route(
                "GET",
                DETAIL_GMAIL_PATH,
                fixture("connections-detail-gmail-generating"),
                fixture("connections-detail-gmail-generating"),
                fixture("connections-detail-gmail-ready"),
            )
            val viewModel = newViewModel("gmail")
            viewModel.setVisible(true)
            val initial = viewModel.settled()
            assertEquals(GuideStatus.Generating, initial.detail?.guide?.status)

            advanceTimeBy(TOOLKIT_GUIDE_POLL_MS - 1)
            runCurrent()
            assertEquals(1, reads(DETAIL_GMAIL_PATH))

            advanceTimeBy(1)
            runCurrent()
            awaitReads(DETAIL_GMAIL_PATH, 2)

            advanceTimeBy(TOOLKIT_GUIDE_POLL_MS)
            runCurrent()
            awaitReads(DETAIL_GMAIL_PATH, 3)

            val done = viewModel.state.first { it.detail?.guide?.status == GuideStatus.Ready }
            val content = requireNotNull(done.detail?.guide?.content)
            assertEquals("https://docs.composio.dev/docs/mcp", content.officialMcpDocUrl)
            assertEquals(3, content.capabilities.size)
            assertEquals("não envia sozinho", content.capabilities[1].accessHint)
            assertEquals(2, content.examples.size)
            assertEquals(1, content.caveats.size)

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(3, reads(DETAIL_GMAIL_PATH))
        }

    @Test
    fun `does not poll out of sight and keeps guide state on transient poll error`() =
        runTest {
            var broken = false
            backend.route("GET", DETAIL_GMAIL_PATH) {
                if (broken) status(503) else fixture("connections-detail-gmail-generating")
            }
            val viewModel = newViewModel("gmail")
            viewModel.settled()

            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(1, reads(DETAIL_GMAIL_PATH))

            viewModel.setVisible(true)
            broken = true
            advanceTimeBy(TOOLKIT_GUIDE_POLL_MS)
            runCurrent()
            awaitReads(DETAIL_GMAIL_PATH, 2)
            withContext(Dispatchers.Default) { delay(50) }
            assertEquals(ConnectionDetailPhase.Ready, viewModel.state.value.phase)
            assertEquals(
                GuideStatus.Generating,
                viewModel.state.value.detail
                    ?.guide
                    ?.status,
            )

            viewModel.setVisible(false)
            val readsBeforeHide = reads(DETAIL_GMAIL_PATH)
            advanceTimeBy(60_000)
            runCurrent()
            assertEquals(readsBeforeHide, reads(DETAIL_GMAIL_PATH))
        }

    @Test
    fun `refreshGuide requests regeneration, updates state, and resumes polling while generating`() =
        runTest {
            backend.route(
                "GET",
                DETAIL_GMAIL_PATH,
                fixture("connections-detail-gmail-ready"),
                fixture("connections-detail-gmail-ready"),
            )
            backend.route("POST", REFRESH_GMAIL_PATH, fixture("connections-guide-generating"))
            val viewModel = newViewModel("gmail")
            viewModel.setVisible(true)
            assertEquals(
                GuideStatus.Ready,
                viewModel
                    .settled()
                    .detail
                    ?.guide
                    ?.status,
            )

            viewModel.refreshGuide()
            val generating = viewModel.state.first { it.detail?.guide?.status == GuideStatus.Generating && !it.refreshingGuide }
            assertNull(generating.notice)
            assertEquals(1, backend.requestsTo("POST", REFRESH_GMAIL_PATH).size)

            advanceTimeBy(TOOLKIT_GUIDE_POLL_MS)
            runCurrent()
            awaitReads(DETAIL_GMAIL_PATH, 2)
            val refreshed = viewModel.state.first { it.detail?.guide?.status == GuideStatus.Ready }
            assertEquals(4, refreshed.detail?.guide?.toolCount)
        }

    @Test
    fun `failed guide retries via refreshGuide and recovers to ready`() =
        runTest {
            // Depois do pedido o servidor já tem o guia pronto: a releitura o traz com a contagem do servidor (5).
            val refreshed = AtomicBoolean(false)
            backend.route("GET", DETAIL_GITHUB_PATH) {
                fixture(if (refreshed.get()) "connections-detail-github-ready" else "connections-detail-github-failed")
            }
            backend.route("POST", REFRESH_GITHUB_PATH) {
                refreshed.set(true)
                fixture("connections-guide-ready")
            }
            val viewModel = newViewModel("github")
            val failed = viewModel.settled()
            assertEquals(GuideStatus.Failed, failed.detail?.guide?.status)
            assertEquals("Não foi possível gerar o guia inicial deste serviço.", failed.detail?.guide?.error)

            viewModel.refreshGuide()
            val recovered = viewModel.state.first { it.detail?.guide?.toolCount == 5 && !it.refreshingGuide }
            assertEquals(GuideStatus.Ready, recovered.detail?.guide?.status)
            assertNull(recovered.notice)
            assertEquals(2, reads(DETAIL_GITHUB_PATH))
        }

    @Test
    fun `failed guide refresh shows error notice and preserves existing guide`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-ready"))
            backend.route("POST", REFRESH_GMAIL_PATH, status(502))
            val viewModel = newViewModel("gmail")
            viewModel.settled()

            viewModel.refreshGuide()
            val state = viewModel.state.first { it.notice != null && !it.refreshingGuide }
            assertEquals(ConnectionsNotice(GUIDE_REFRESH_FAILURE, ok = false), state.notice)
            assertEquals(GuideStatus.Ready, state.detail?.guide?.status)
        }

    @Test
    fun `404 maps to NotFound and 500 recovers via retry`() =
        runTest {
            backend.route("GET", DETAIL_NOTION_PATH, status(404))
            val missing = newViewModel("notion")
            assertEquals(ConnectionDetailPhase.NotFound, missing.settled().phase)

            backend.route("GET", DETAIL_GMAIL_PATH, status(500), fixture("connections-detail-gmail-ready"))
            val failing = newViewModel("gmail")
            val failed = failing.settled()
            assertEquals(ConnectionDetailPhase.Failed, failed.phase)
            assertEquals(ConnectionsNotice(CONNECTIONS_FAILURE, ok = false), failed.notice)

            failing.retry()
            val recovered = failing.state.first { it.phase == ConnectionDetailPhase.Ready }
            assertEquals("Gmail", recovered.detail?.name)
        }

    @Test
    fun `filters tools by search query and access level and toggles parameters`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-ready"))
            val viewModel = newViewModel("gmail")
            val ready = viewModel.settled()
            assertTrue(ready.hasChatTools)
            assertEquals(4, ready.filteredTools.size)

            viewModel.setToolFilter(ToolFilter.Read)
            assertEquals(
                listOf("GMAIL_FETCH_EMAILS", "GMAIL_LIST_LABELS"),
                viewModel.state.value.filteredTools
                    .map { it.slug },
            )

            viewModel.setToolFilter(ToolFilter.Send)
            assertEquals(
                listOf("GMAIL_SEND_EMAIL"),
                viewModel.state.value.filteredTools
                    .map { it.slug },
            )

            viewModel.setToolFilter(ToolFilter.Chat)
            assertEquals(
                listOf("GMAIL_FETCH_EMAILS", "GMAIL_CREATE_EMAIL_DRAFT"),
                viewModel.state.value.filteredTools
                    .map { it.slug },
            )

            viewModel.setToolFilter(ToolFilter.All)
            viewModel.setToolQuery("rascunho")
            assertEquals(
                listOf("GMAIL_CREATE_EMAIL_DRAFT"),
                viewModel.state.value.filteredTools
                    .map { it.slug },
            )

            viewModel.setToolQuery("GMAIL_LIST")
            assertEquals(
                listOf("GMAIL_LIST_LABELS"),
                viewModel.state.value.filteredTools
                    .map { it.slug },
            )

            viewModel.toggleToolParams("GMAIL_CREATE_EMAIL_DRAFT")
            assertTrue("GMAIL_CREATE_EMAIL_DRAFT" in viewModel.state.value.expandedToolSlugs)
            viewModel.toggleToolParams("GMAIL_CREATE_EMAIL_DRAFT")
            assertFalse("GMAIL_CREATE_EMAIL_DRAFT" in viewModel.state.value.expandedToolSlugs)
        }

    @Test
    fun `connects via Connect Link, reloads on resume, and disconnects in two steps`() =
        runTest {
            // Depois da desconexão o servidor já não tem a conta: é o que a releitura traz.
            val deleted = AtomicBoolean(false)
            backend.route("GET", DETAIL_GMAIL_PATH) {
                fixture(if (deleted.get()) "connections-detail-gmail-disconnected" else "connections-detail-gmail-ready")
            }
            backend.route("POST", CONNECTIONS_PATH, fixture("connections-start-result"))
            backend.route("DELETE", "$CONNECTIONS_PATH/ca_gmail") {
                deleted.set(true)
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel("gmail")
            val ready = viewModel.settled()
            val account = requireNotNull(ready.detail?.accounts?.single())

            viewModel.connect()
            val link = viewModel.links.first()
            assertEquals("https://connect.composio.dev/link/lk_abc123", link)
            val startReq = backend.requestsTo("POST", CONNECTIONS_PATH).single()
            assertEquals(Json.parseToJsonElement("""{"toolkit":"gmail"}"""), Json.parseToJsonElement(startReq.body.readUtf8()))

            viewModel.onPause()
            viewModel.onResume()
            awaitReads(DETAIL_GMAIL_PATH, 2)

            viewModel.disconnect(account)
            assertEquals("ca_gmail", viewModel.state.value.confirmingId)
            assertTrue(backend.requestsTo("DELETE", "$CONNECTIONS_PATH/ca_gmail").isEmpty())

            viewModel.disconnect(account)
            viewModel.state.first { it.notice != null && it.busy == null }
            assertEquals(1, backend.requestsTo("DELETE", "$CONNECTIONS_PATH/ca_gmail").size)
            // A tela fica com o que a releitura depois da desconexão traz (o guia gerado mais tarde só vem dela).
            val afterDisconnect = viewModel.state.first { it.detail?.guide?.generatedAt == "2026-12-16T13:00:00.000Z" }
            assertTrue(
                afterDisconnect.detail
                    ?.accounts
                    .orEmpty()
                    .isEmpty(),
            )
            assertEquals(ConnectionsNotice("Gmail desconectado.", ok = true), afterDisconnect.notice)
            assertNull(afterDisconnect.confirmingId)
        }

    @Test
    fun `only a service without login shows the key field, and saving it brings the account`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-ready"))
            assertNull(
                newViewModel("gmail")
                    .settled()
                    .detail
                    ?.keyForm,
            )

            val saved = AtomicBoolean(false)
            backend.route("GET", DETAIL_EXA_PATH) {
                fixture(if (saved.get()) "connections-detail-exa-connected" else "connections-detail-exa")
            }
            backend.route("POST", CONNECTIONS_PATH, status(422))
            val viewModel = newViewModel("exa")
            val form = requireNotNull(viewModel.settled().detail?.keyForm)
            val key = form.fields.first()
            assertEquals(listOf("API Key", "Endereço da API"), form.fields.map { it.label })

            // Sem a chave, nada é enviado.
            viewModel.saveKey()
            assertTrue(backend.requestsTo("POST", CONNECTIONS_PATH).isEmpty())

            viewModel.typeKey(key, "exa-0123456789")
            viewModel.saveKey()
            val refused = viewModel.state.first { it.keyDraft.problem != null }.keyDraft
            assertEquals(ServiceKeyTexts.REJECTED, refused.problem)
            assertEquals("exa-0123456789", refused.value(key))

            backend.route("POST", CONNECTIONS_PATH) {
                saved.set(true)
                fixture("connections-start-connected")
            }
            viewModel.saveKey()
            val done =
                viewModel.state.first {
                    it.detail
                        ?.accounts
                        .orEmpty()
                        .isNotEmpty()
                }
            assertEquals("", done.keyDraft.value(key))
            assertEquals(ConnectionsNotice(ServiceKeyTexts.saved("Exa"), ok = true), done.notice)
            val request = backend.requestsTo("POST", CONNECTIONS_PATH).last()
            assertEquals(Fixtures.json("connections-start-key-input"), Json.parseToJsonElement(request.body.readUtf8()))
        }

    @Test
    fun `connecting a service without login opens the dialog instead of a page`() =
        runTest {
            val saved = AtomicBoolean(false)
            backend.route("GET", DETAIL_EXA_PATH) {
                fixture(if (saved.get()) "connections-detail-exa-connected" else "connections-detail-exa")
            }
            backend.route("POST", CONNECTIONS_PATH, fixture("connections-start-key"))
            val viewModel = newViewModel("exa")
            viewModel.settled()

            viewModel.connect()
            val asked = requireNotNull(viewModel.state.first { it.asking != null && it.busy == null }.asking)
            assertEquals("Exa", asked.service.name)
            assertTrue(asked.draft.values.isEmpty())

            viewModel.typeAskedKey(asked.form.fields.first(), "exa-0123456789")
            // O que se digita no diálogo não aparece na seção de baixo.
            assertTrue(
                viewModel.state.value.keyDraft.values
                    .isEmpty(),
            )
            viewModel.dismissAskedKey()
            assertNull(viewModel.state.value.asking)

            viewModel.connect()
            viewModel.state.first { it.asking != null && it.busy == null }
            viewModel.typeAskedKey(asked.form.fields.first(), "exa-0123456789")
            backend.route("POST", CONNECTIONS_PATH) {
                saved.set(true)
                fixture("connections-start-connected")
            }
            viewModel.saveAskedKey()
            val done =
                viewModel.state.first {
                    it.detail
                        ?.accounts
                        .orEmpty()
                        .isNotEmpty()
                }
            assertNull(done.asking)
            assertEquals(ConnectionsNotice(ServiceKeyTexts.saved("Exa"), ok = true), done.notice)
        }

    @Test
    fun `failed disconnect keeps account and warns, and multi-account fixture decodes cleanly`() =
        runTest {
            backend.route("GET", DETAIL_NOTION_PATH, fixture("connections-detail-notion-multi"))
            backend.route("DELETE", "$CONNECTIONS_PATH/ca_notion", status(500))
            val viewModel = newViewModel("notion")
            val ready = viewModel.settled()
            val detail = requireNotNull(ready.detail)
            assertEquals(2, detail.accounts.size)
            assertEquals(ChatSupportStatus.Planned, detail.chatSupport.status)
            assertEquals(GuideStatus.Unavailable, detail.guide.status)
            assertTrue(detail.tools.isEmpty())
            assertFalse(ready.hasChatTools)

            val expired = detail.accounts.last()
            viewModel.disconnect(expired)
            viewModel.disconnect(expired)
            val afterFail = viewModel.state.first { it.notice != null && it.busy == null }
            assertEquals(2, afterFail.detail?.accounts?.size)
            assertEquals(ConnectionsNotice(CONNECTIONS_DISCONNECT_FAILURE, ok = false), afterFail.notice)

            viewModel.markPromptCopied(0)
            assertEquals(0, viewModel.state.value.copiedPromptIndex)
            assertEquals(ConnectionsNotice(PROMPT_COPIED_NOTICE, ok = true), viewModel.state.value.notice)
        }

    @Test
    fun `all generated connection detail and guide fixtures decode cleanly`() =
        runTest {
            val failedGuide = Fixtures.text("connections-guide-failed")
            assertTrue(failedGuide.contains("Tempo esgotado"))
            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-ready"))
            val viewModel = newViewModel("gmail")
            val detail = requireNotNull(viewModel.settled().detail)
            assertEquals(ToolAccess.Read, detail.tools[0].access)
            assertEquals(ToolAccess.Write, detail.tools[1].access)
            assertEquals(ToolAccess.Send, detail.tools[2].access)
        }

    /** Uma leitura do detalhe que o servidor segura até o teste soltá-la; as outras respondem na hora. */
    private class HeldRead {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val armed = AtomicBoolean(false)

        fun hold() {
            if (armed.getAndSet(false)) {
                entered.countDown()
                release.await(5, TimeUnit.SECONDS)
            }
        }
    }

    @Test
    fun `a read that started before a disconnect cannot bring the account back`() =
        runTest {
            val held = HeldRead()
            val deleted = AtomicBoolean(false)
            backend.route("GET", DETAIL_GMAIL_PATH) {
                // A resposta é a do momento em que a leitura chegou; a que vem depois da desconexão já não tem a conta.
                val body = fixture(if (deleted.get()) "connections-detail-gmail-disconnected" else "connections-detail-gmail-ready")
                held.hold()
                body
            }
            backend.route("DELETE", "$CONNECTIONS_PATH/ca_gmail") {
                deleted.set(true)
                MockResponse().setResponseCode(204)
            }
            val viewModel = newViewModel("gmail")
            val account =
                requireNotNull(
                    viewModel
                        .settled()
                        .detail
                        ?.accounts
                        ?.single(),
                )

            held.armed.set(true)
            viewModel.refresh()
            withContext(Dispatchers.Default) { held.entered.await(5, TimeUnit.SECONDS) }
            viewModel.disconnect(account)
            viewModel.disconnect(account)
            viewModel.state.first { it.notice?.ok == true && it.busy == null }
            held.release.countDown()

            val state = viewModel.state.first { !it.refreshing }
            assertTrue(
                state.detail
                    ?.accounts
                    .orEmpty()
                    .isEmpty(),
            )
            assertEquals(ConnectionsNotice("Gmail desconectado.", ok = true), state.notice)
        }

    @Test
    fun `a read that started before a guide refresh cannot stop the polling of the new guide`() =
        runTest {
            val held = HeldRead()
            // Depois da regeneração pedida o servidor ainda gera o guia; o teste o libera mais adiante.
            val regenerated = AtomicBoolean(false)
            val finished = AtomicBoolean(false)
            backend.route("GET", DETAIL_GMAIL_PATH) {
                // O corpo da resposta é escolhido quando a leitura chega, antes de ficar parada: é o que o servidor sabia então.
                val body =
                    if (!regenerated.get() || finished.get()) "connections-detail-gmail-ready" else "connections-detail-gmail-generating"
                held.hold()
                fixture(body)
            }
            backend.route("POST", REFRESH_GMAIL_PATH) {
                regenerated.set(true)
                fixture("connections-guide-generating")
            }
            val viewModel = newViewModel("gmail")
            viewModel.setVisible(true)
            assertEquals(
                GuideStatus.Ready,
                viewModel
                    .settled()
                    .detail
                    ?.guide
                    ?.status,
            )

            held.armed.set(true)
            viewModel.refresh()
            withContext(Dispatchers.Default) { held.entered.await(5, TimeUnit.SECONDS) }
            viewModel.refreshGuide()
            viewModel.state.first { it.detail?.guide?.status == GuideStatus.Generating && !it.refreshingGuide }
            held.release.countDown()

            // A leitura velha traz o guia pronto, mas já não vale: continua gerando e o polling segue ligado.
            val afterStale = viewModel.state.first { !it.refreshing }
            assertEquals(GuideStatus.Generating, afterStale.detail?.guide?.status)

            // Só agora a tela fica à vista: o polling liga porque o guia ainda está gerando.
            viewModel.setVisible(true)
            // As leituras do polling nascem na geração atual e são aceitas, até o servidor terminar o guia.
            val readsBefore = reads(DETAIL_GMAIL_PATH)
            advanceTimeBy(TOOLKIT_GUIDE_POLL_MS)
            runCurrent()
            awaitReads(DETAIL_GMAIL_PATH, readsBefore + 1)
            finished.set(true)
            val polled = viewModel.state.first { it.detail?.guide?.status == GuideStatus.Ready }
            assertEquals(4, polled.detail?.guide?.toolCount)
        }

    @Test
    fun `clears confirmingId on refresh, refreshGuide, and resume reload, and validates redirectUrl scheme`() =
        runTest {
            backend.route(
                "GET",
                DETAIL_GMAIL_PATH,
                fixture("connections-detail-gmail-ready"),
                fixture("connections-detail-gmail-ready"),
                fixture("connections-detail-gmail-ready"),
            )
            backend.route("POST", REFRESH_GMAIL_PATH, fixture("connections-guide-generating"))
            backend.route(
                "POST",
                CONNECTIONS_PATH,
                MockResponse().setBody("""{"kind":"login","redirectUrl":"javascript:alert(1)"}"""),
            )
            val viewModel = newViewModel("gmail")
            val ready = viewModel.settled()
            val account = requireNotNull(ready.detail?.accounts?.single())

            viewModel.disconnect(account)
            assertEquals("ca_gmail", viewModel.state.value.confirmingId)

            viewModel.refresh()
            assertNull(viewModel.state.first { !it.refreshing }.confirmingId)

            viewModel.disconnect(account)
            assertEquals("ca_gmail", viewModel.state.value.confirmingId)

            viewModel.refreshGuide()
            assertNull(viewModel.state.first { !it.refreshingGuide }.confirmingId)

            viewModel.disconnect(account)
            assertEquals("ca_gmail", viewModel.state.value.confirmingId)

            viewModel.onPause()
            viewModel.onResume()
            awaitReads(DETAIL_GMAIL_PATH, 3)
            assertNull(viewModel.state.value.confirmingId)

            viewModel.connect()
            val afterUnsafe = viewModel.state.first { it.notice != null && it.busy == null }
            assertEquals(ConnectionsNotice(CONNECTIONS_START_FAILURE, ok = false), afterUnsafe.notice)
            assertNull(safeHttpUrl("javascript:alert(1)"))
            assertNull(safeHttpUrl("data:text/html,<script>"))
            assertEquals("https://connect.composio.dev/link/x", safeHttpUrl("https://connect.composio.dev/link/x"))
        }

    @Test
    fun `tools list shows blocks of 100 and starts over when the query or filter changes`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH, fixture("connections-detail-gmail-ready"))
            val viewModel = newViewModel("gmail")
            assertEquals(TOOLS_PAGE, viewModel.settled().toolsShown)

            viewModel.showMoreTools()
            viewModel.showMoreTools()
            assertEquals(3 * TOOLS_PAGE, viewModel.state.value.toolsShown)

            viewModel.setToolQuery("rascunho")
            assertEquals(TOOLS_PAGE, viewModel.state.value.toolsShown)
            viewModel.showMoreTools()
            viewModel.setToolFilter(ToolFilter.Read)
            assertEquals(TOOLS_PAGE, viewModel.state.value.toolsShown)

            // O mesmo texto do `moreToolsLabel` do web.
            assertEquals("Mostrar mais 100 · 100 de 250", moreToolsLabel(100, 250))
            assertEquals("Mostrar mais 50 · 200 de 250", moreToolsLabel(200, 250))
        }

    @Test
    fun `refreshing keeps the previous guide while the new one is generated and after it fails`() =
        runTest {
            val refreshed = AtomicBoolean(false)
            backend.route("GET", DETAIL_GMAIL_PATH) {
                fixture(if (refreshed.get()) "connections-detail-gmail-refresh-failed" else "connections-detail-gmail-ready")
            }
            backend.route("POST", REFRESH_GMAIL_PATH) {
                refreshed.set(true)
                fixture("connections-guide-regenerating")
            }
            val viewModel = newViewModel("gmail")
            viewModel.settled()

            viewModel.refreshGuide()
            // A releitura chega com a geração nova falha: o guia anterior continua, com o erro da tentativa.
            val failed = viewModel.state.first { it.detail?.guide?.status == GuideStatus.Failed && !it.refreshingGuide }
            val guide = requireNotNull(failed.detail?.guide)
            assertEquals("Sem modelo configurado.", guide.error)
            assertEquals(4, guide.toolCount)
            assertTrue(requireNotNull(guide.content).overview.isNotBlank())
            assertNull(failed.notice)
        }

    @Test
    fun `the 429 of too many requests under way is not the weekly limit and shows the text of the server`() =
        runTest {
            backend.route("GET", DETAIL_GMAIL_PATH) { fixture("connections-detail-gmail-ready") }
            backend.route("POST", REFRESH_GMAIL_PATH) { fixture("open-run-limit-refusal", code = 429) }
            val viewModel = newViewModel("gmail")
            viewModel.settled()

            viewModel.refreshGuide()
            val refused = viewModel.state.first { it.notice != null && !it.refreshingGuide }

            val text =
                Fixtures
                    .json("open-run-limit-refusal")
                    .jsonObject
                    .getValue("error")
                    .jsonPrimitive.content
            assertEquals(ConnectionsNotice(text, ok = false), refused.notice)
        }

    @Test
    fun `the weekly limit refusal shows the notice and rereads the detail with the date`() =
        runTest {
            val refused = AtomicBoolean(false)
            backend.route("GET", DETAIL_GMAIL_PATH) {
                fixture(if (refused.get()) "connections-detail-gmail-refresh-locked" else "connections-detail-gmail-ready")
            }
            backend.route("POST", REFRESH_GMAIL_PATH) {
                refused.set(true)
                fixture("connections-guide-refresh-limit", code = 429)
            }
            val viewModel = newViewModel("gmail")
            assertNull(
                viewModel
                    .settled()
                    .detail
                    ?.guide
                    ?.refreshAvailableAt,
            )

            viewModel.refreshGuide()
            val locked = viewModel.state.first { it.detail?.guide?.refreshAvailableAt != null && !it.refreshingGuide }
            assertEquals(ConnectionsNotice(GUIDE_REFRESH_LIMIT_NOTICE, ok = false), locked.notice)
            assertEquals("2026-12-23T12:00:00.000Z", locked.detail?.guide?.refreshAvailableAt)
            assertEquals(GuideStatus.Ready, locked.detail?.guide?.status)

            // O mesmo texto do `guideRefreshLockLabel` do web.
            assertEquals(
                "Limite de 3 atualizações por semana · libera em 23/12",
                guideRefreshLockLabel("2026-12-23T12:00:00.000Z", ZoneOffset.UTC),
            )
        }
}
