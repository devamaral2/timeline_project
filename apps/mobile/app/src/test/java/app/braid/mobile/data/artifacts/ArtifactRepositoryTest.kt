package app.braid.mobile.data.artifacts

import app.braid.mobile.domain.artifact.AgentFileData
import app.braid.mobile.domain.artifact.ArtifactFilters
import app.braid.mobile.domain.artifact.ArtifactNotFoundException
import app.braid.mobile.domain.artifact.ArtifactType
import app.braid.mobile.domain.artifact.FoodData
import app.braid.mobile.domain.artifact.FoodGeneration
import app.braid.mobile.domain.artifact.SleepData
import app.braid.mobile.domain.artifact.TextData
import app.braid.mobile.domain.artifact.TrainingData
import app.braid.mobile.domain.artifact.UnknownData
import app.braid.mobile.domain.artifact.WorkoutCatalogData
import app.braid.mobile.domain.artifact.WorkoutCategory
import app.braid.mobile.domain.artifact.WorkoutSnapshot
import app.braid.mobile.domain.task.TaskKind
import app.braid.mobile.support.TestBackend
import app.braid.mobile.support.TestBackend.Companion.fixture
import app.braid.mobile.support.TestBackend.Companion.status
import app.braid.mobile.support.TestGraph
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/** O repositório de artefatos contra a fronteira de rede: consulta, contratos de cada tipo e erros. */
class ArtifactRepositoryTest {
    private lateinit var backend: TestBackend
    private lateinit var repository: DefaultArtifactRepository

    @Before
    fun setUp() {
        backend = TestBackend()
        repository = DefaultArtifactRepository(TestGraph(backend).apis.create(ArtifactsApi::class.java))
    }

    @After
    fun tearDown() = backend.close()

    @Test
    fun `an unfiltered list sends no query at all and reads every type`() =
        runTest {
            backend.route("GET", "/api/artifacts", fixture("documents-list"))

            val artifacts = repository.list()

            val request = backend.requestsTo("GET", "/api/artifacts").single()
            assertNull(request.requestUrl!!.query)
            assertEquals(ArtifactType.known, artifacts.map { it.type })
        }

    @Test
    fun `type, tag, text and the global scope go to the API as the web sends them`() =
        runTest {
            backend.route("GET", "/api/artifacts", fixture("documents-global-foods"))

            val artifacts = repository.list(ArtifactFilters(type = ArtifactType.Food, global = true, tag = "casa", query = "  banana "))

            val url = backend.requestsTo("GET", "/api/artifacts").single().requestUrl!!
            assertEquals("food", url.queryParameter("type"))
            assertEquals("global", url.queryParameter("scope"))
            assertEquals("casa", url.queryParameter("tag"))
            assertEquals("banana", url.queryParameter("q"))
            assertTrue(artifacts.single().global)
        }

    @Test
    fun `a blank text is not sent`() =
        runTest {
            backend.route("GET", "/api/artifacts", fixture("documents-list-empty"))

            assertTrue(repository.list(ArtifactFilters(query = "   ")).isEmpty())

            assertNull(
                backend
                    .requestsTo("GET", "/api/artifacts")
                    .single()
                    .requestUrl!!
                    .query,
            )
        }

    @Test
    fun `a text document keeps its body, tags and linked tasks`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-text", fixture("documents-detail-text"))

            val artifact = repository.get("doc-text")

            assertEquals("Ideias para o projeto", artifact.name)
            assertEquals(listOf("trabalho", "ideias"), artifact.tags)
            assertFalse(artifact.global)
            assertTrue((artifact.data as TextData).body.startsWith("# Ideias para o projeto"))
            assertEquals(listOf("creates", "uses"), artifact.tasks.map { it.relation })
            assertEquals(TaskKind.Training, artifact.tasks[1].kind)
            assertNotNull(artifact.tasks[0].startedAt)
        }

    @Test
    fun `the new free text types keep their type, body, tags and linked tasks`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-news", fixture("documents-detail-news"))
            backend.route("GET", "/api/artifacts/doc-email", fixture("documents-detail-email-summary"))
            backend.route("GET", "/api/artifacts/doc-youtube", fixture("documents-detail-youtube-transcript"))

            val news = repository.get("doc-news")
            val email = repository.get("doc-email")
            val transcript = repository.get("doc-youtube")

            val all = listOf(news, email, transcript)
            assertEquals(listOf(ArtifactType.News, ArtifactType.EmailSummary, ArtifactType.YoutubeTranscript), all.map { it.type })
            assertEquals(listOf("news", "email_summary", "youtube_transcript"), all.map { it.typeCode })
            assertEquals(listOf("leitura"), news.tags)
            assertTrue((news.data as TextData).body.startsWith("# Notícias da manhã"))
            assertTrue((email.data as TextData).body.contains("A fatura vence amanhã"))
            assertTrue((transcript.data as TextData).body.contains("Como podar roseiras"))
        }

    @Test
    fun `a list with a type this app does not know keeps every item, the unknown ones included`() =
        runTest {
            backend.route("GET", "/api/artifacts", fixture("documents-list-unknown"))

            val artifacts = repository.list()

            assertEquals(
                listOf("Ideias para o projeto", "Mapa do futuro", "Projeção sem texto", "Notícias da manhã"),
                artifacts.map { it.name },
            )
            assertEquals(
                listOf(ArtifactType.Text, ArtifactType.Unknown, ArtifactType.Unknown, ArtifactType.News),
                artifacts.map { it.type },
            )
            assertEquals(listOf("text", "hologram", "hologram", "news"), artifacts.map { it.typeCode })
            assertTrue((artifacts[1].data as TextData).body.startsWith("# Mapa do futuro"))
            assertEquals(UnknownData, artifacts[2].data)
        }

    @Test
    fun `the detail of an unknown type reads its body as text, with tags and linked tasks`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-future", fixture("documents-detail-unknown"))

            val artifact = repository.get("doc-future")

            assertEquals(ArtifactType.Unknown, artifact.type)
            assertEquals("hologram", artifact.typeCode)
            assertEquals(listOf("novo"), artifact.tags)
            assertTrue((artifact.data as TextData).body.contains("Texto de um tipo que este app não conhece."))
            assertEquals(listOf("task-1", "task-3"), artifact.tasks.map { it.taskId })
        }

    @Test
    fun `the detail of an unknown type without a body keeps only the name`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-future-bare", fixture("documents-detail-unknown-no-body"))

            val artifact = repository.get("doc-future-bare")

            assertEquals(ArtifactType.Unknown, artifact.type)
            assertEquals("Projeção sem texto", artifact.name)
            assertEquals(UnknownData, artifact.data)
        }

    @Test
    fun `a food document keeps totals, items and the recipe, and one being calculated says so`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-food", fixture("documents-detail-food"))
            backend.route("GET", "/api/artifacts/doc-food-pending", fixture("documents-detail-food-pending"))

            val food = repository.get("doc-food").data as FoodData
            val pending = repository.get("doc-food-pending").data as FoodData

            assertEquals(612.5, food.totals.calories, 0.0)
            assertEquals(listOf("Arroz", "Frango grelhado"), food.items.map { it.name })
            assertTrue(food.recipe!!.suggested)
            assertEquals(3, food.recipe!!.steps.size)
            assertTrue(food.modelEstimate)
            assertNull(food.generation)
            assertEquals(FoodGeneration.Pending, pending.generation)
            assertTrue(pending.items.isEmpty())
        }

    @Test
    fun `training, sleep, exercise and agent file documents decode`() =
        runTest {
            backend.route("GET", "/api/artifacts", fixture("documents-list"))

            val byType = repository.list().associateBy { it.type }

            val training = byType.getValue(ArtifactType.Training).data as TrainingData
            assertEquals(640.0, training.caloriesBurned, 0.0)
            assertTrue(training.workouts[0] is WorkoutSnapshot.Cardio)
            assertEquals(3, (training.workouts[1] as WorkoutSnapshot.Weightlifting).sets.size)
            assertTrue(training.workouts[2] is WorkoutSnapshot.Free)
            assertEquals(450.0, (byType.getValue(ArtifactType.Sleep).data as SleepData).trackedSleepTime, 0.0)
            val workout = byType.getValue(ArtifactType.Workout)
            assertTrue(workout.global)
            assertEquals(WorkoutCategory.Cardio, (workout.data as WorkoutCatalogData).category)
            assertEquals("hermes/skills/pesquisar/SKILL.md", (byType.getValue(ArtifactType.Skill).data as AgentFileData).path)
        }

    @Test
    fun `a night of sleep with every optional field decodes them all`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-sleep-night", fixture("documents-detail-sleep-night"))

            val sleep = repository.get("doc-sleep-night").data as SleepData

            assertEquals(447.0, sleep.trackedSleepTime, 0.0)
            assertEquals(87.0, sleep.score, 0.0)
            assertEquals("01:44", sleep.bedtime)
            assertEquals("09:11", sleep.wakeTime)
            assertEquals(90.0, sleep.deepMinutes!!, 0.0)
            assertEquals(240.0, sleep.lightMinutes!!, 0.0)
            assertEquals(100.0, sleep.remMinutes!!, 0.0)
            assertEquals(20.0, sleep.awakeMinutes!!, 0.0)
            assertEquals(52.0, sleep.restingHeartRateBpm!!, 0.0)
            assertEquals(3, sleep.awakenings)
        }

    @Test
    fun `a night of sleep with a date carries the night before it`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-sleep-compared", fixture("documents-detail-sleep-compared"))

            val artifact = repository.get("doc-sleep-compared")
            val sleep = artifact.data as SleepData
            val previous = artifact.previousNight!!

            assertEquals("2026-12-02", sleep.date)
            assertEquals("2026-12-01", previous.date)
            assertEquals(199.0, previous.data.trackedSleepTime, 0.0)
            assertEquals(40.0, previous.data.score, 0.0)
            assertEquals("2026-12-01", previous.data.date)
            assertEquals(29.0, previous.data.deepMinutes!!, 0.0)
            assertEquals(72.0, previous.data.restingHeartRateBpm!!, 0.0)
            assertEquals(7, previous.data.awakenings)
            assertNull(previous.data.bedtime)
        }

    @Test
    fun `a null or absent previous night leaves the artifact without one`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-sleep-no-previous", fixture("documents-detail-sleep-no-previous"))
            backend.route("GET", "/api/artifacts/doc-sleep-night", fixture("documents-detail-sleep-night"))

            val explicitNull = repository.get("doc-sleep-no-previous")
            val absent = repository.get("doc-sleep-night")

            assertEquals("2026-12-02", (explicitNull.data as SleepData).date)
            assertNull(explicitNull.previousNight)
            assertNull((absent.data as SleepData).date)
            assertNull(absent.previousNight)
        }

    @Test
    fun `a legacy night of sleep keeps every optional field empty`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-sleep", fixture("documents-detail-sleep"))

            val sleep = repository.get("doc-sleep").data as SleepData

            assertEquals(450.0, sleep.trackedSleepTime, 0.0)
            assertNull(sleep.bedtime)
            assertNull(sleep.wakeTime)
            assertNull(sleep.deepMinutes)
            assertNull(sleep.lightMinutes)
            assertNull(sleep.remMinutes)
            assertNull(sleep.awakeMinutes)
            assertNull(sleep.restingHeartRateBpm)
            assertNull(sleep.awakenings)
        }

    @Test
    fun `a night with only some fields keeps a zero as informed`() =
        runTest {
            backend.route("GET", "/api/artifacts/doc-sleep-partial", fixture("documents-detail-sleep-partial"))

            val sleep = repository.get("doc-sleep-partial").data as SleepData

            assertEquals(0.0, sleep.awakeMinutes!!, 0.0)
            assertEquals(0, sleep.awakenings)
            assertEquals("23:30", sleep.bedtime)
            assertNull(sleep.deepMinutes)
            assertNull(sleep.wakeTime)
        }

    @Test
    fun `a document that does not exist, or belongs to someone else, is not found`() =
        runTest {
            backend.route("GET", "/api/artifacts/gone", status(404))
            backend.route("GET", "/api/artifacts/theirs", status(403))
            backend.route("GET", "/api/artifacts/broken", status(500))

            for (id in listOf("gone", "theirs")) {
                try {
                    repository.get(id)
                    fail("$id should not be found")
                } catch (expected: ArtifactNotFoundException) {
                    assertEquals("Artefato não encontrado.", expected.message)
                }
            }
            try {
                repository.get("broken")
                fail("a server error is not a missing document")
            } catch (expected: retrofit2.HttpException) {
                assertEquals(500, expected.code())
            }
        }

    @Test
    fun `a saved artifact keeps the instant it was saved, and one that is not saved has none`() =
        runTest {
            backend.route("GET", "/api/artifacts", fixture("documents-list-saved"))

            val artifacts = repository.list()

            assertEquals(java.time.Instant.parse("2026-09-13T10:00:00.000Z"), artifacts[0].bookmarkedAt)
            assertNull(artifacts[1].bookmarkedAt)
            assertEquals(java.time.Instant.parse("2026-09-14T09:00:00.000Z"), artifacts[2].bookmarkedAt)
        }

    @Test
    fun `saving and unsaving put the bookmark flag on the bookmark route, without a revision`() =
        runTest {
            backend.route("PUT", "/api/artifacts/doc-text/bookmark", MockResponse().setResponseCode(204))

            repository.setBookmark("doc-text", true)
            repository.setBookmark("doc-text", false)

            val bodies = backend.requestsTo("PUT", "/api/artifacts/doc-text/bookmark").map { it.body.readUtf8() }
            assertEquals(listOf("""{"bookmarked":true}""", """{"bookmarked":false}"""), bodies)
        }

    @Test
    fun `a refused bookmark is an error for the screen to roll back`() =
        runTest {
            backend.route("PUT", "/api/artifacts/doc-text/bookmark", status(409))

            try {
                repository.setBookmark("doc-text", true)
                fail("a refused bookmark must not look saved")
            } catch (expected: retrofit2.HttpException) {
                assertEquals(409, expected.code())
            }
        }
}
