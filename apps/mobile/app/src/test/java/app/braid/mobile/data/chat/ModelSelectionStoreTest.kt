package app.braid.mobile.data.chat

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.stringPreferencesKey
import app.braid.mobile.domain.chat.ModelFavorite
import app.braid.mobile.domain.request.ModelProvider
import app.braid.mobile.support.closeAndJoin
import app.braid.mobile.support.fixtureCases
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Os favoritos da folha no DataStore de verdade, num arquivo temporário: "fechar o app" é abrir outro DataStore no mesmo arquivo. */
class ModelSelectionStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val scopes = mutableListOf<CoroutineScope>()

    @After
    fun tearDown() = runBlocking { scopes.closeAndJoin() }

    private fun open() =
        PreferenceDataStoreFactory
            .create(
                scope = CoroutineScope(SupervisorJob() + Dispatchers.IO).also(scopes::add),
            ) { folder.root.resolve("settings.preferences_pb") }

    private val gemini = ModelFavorite(ModelProvider.OpenRouter, "google/gemini-4-neon")
    private val sonnet = ModelFavorite(ModelProvider.Anthropic, "claude-sonnet-5-5")

    @Test
    fun `with no favorites stored the list is empty`() =
        runBlocking {
            assertEquals(emptyList<ModelFavorite>(), DataStoreModelSelectionStore(open()).readFavorites())
        }

    @Test
    fun `the favorites survive closing the app, in the order they were saved`() =
        runBlocking {
            DataStoreModelSelectionStore(open()).writeFavorites(listOf(gemini, sonnet))
            scopes.closeAndJoin()

            assertEquals(listOf(gemini, sonnet), DataStoreModelSelectionStore(open()).readFavorites())
        }

    @Test
    fun `the favorites are stored as the list the web keeps, and nothing of the choice is stored`() =
        runBlocking {
            val store = open()
            DataStoreModelSelectionStore(store).writeFavorites(listOf(gemini, sonnet))

            val preferences = store.data.first()
            assertEquals(
                """[{"provider":"openrouter","model":"google/gemini-4-neon"},{"provider":"anthropic","model":"claude-sonnet-5-5"}]""",
                preferences[stringPreferencesKey("model_favorites")],
            )
            // O padrão é o da pessoa, no servidor: a escolha de modelo não fica no aparelho (spec #434).
            assertNull(preferences[stringPreferencesKey("model_selection")])
        }

    @Test
    fun `a favorite of a provider the app does not name is kept`() =
        runBlocking {
            val groq = ModelFavorite(ModelProvider("groq"), "llama-5-70b")
            val store = DataStoreModelSelectionStore(open())
            store.writeFavorites(listOf(gemini, groq))

            assertEquals(listOf(gemini, groq), store.readFavorites())
        }

    private fun favorites(element: JsonElement): List<ModelFavorite> =
        element.jsonArray.map {
            val json = it.jsonObject
            ModelFavorite(
                requireNotNull(ModelProvider.fromCodeOrNull(json.getValue("provider").jsonPrimitive.content)),
                json.getValue("model").jsonPrimitive.content,
            )
        }

    @Test
    fun `stored text is read as tolerantly as the web reads it`() {
        for (case in fixtureCases("model-favorites", "readStoredFavorites")) {
            assertEquals(case.toString(), favorites(case.result), decodeFavorites(case.nullableString(0)))
        }
    }
}
