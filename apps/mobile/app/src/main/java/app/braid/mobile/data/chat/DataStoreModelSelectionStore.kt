package app.braid.mobile.data.chat

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.preferences.safeData
import app.braid.mobile.domain.chat.ModelSelectionStore
import kotlinx.coroutines.flow.first
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import javax.inject.Inject
import javax.inject.Singleton

private val MODEL_FAVORITES = stringPreferencesKey("model_favorites")

/**
 * Lê os ids guardados, com a tolerância do `readFavoriteIds` do web: texto ausente, quebrado ou que não é uma lista vale
 * lista vazia; entrada vazia ou que não é texto é largada, e a repetida também.
 */
internal fun decodeFavorites(raw: String?): List<String> {
    if (raw.isNullOrEmpty()) return emptyList()
    val parsed = runCatching { BraidJson.parseToJsonElement(raw) }.getOrNull() as? JsonArray ?: return emptyList()
    return parsed.mapNotNull { entry -> (entry as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() } }.distinct()
}

internal fun encodeFavorites(favorites: List<String>): String = BraidJson.encodeToString(ListSerializer(String.serializer()), favorites)

/**
 * Os favoritos do seletor no DataStore, na chave `model_favorites`: uma lista JSON de ids de modelo na ordem em que foram
 * guardados, uma só para o app inteiro (o `braid.model-favorites` do web).
 */
@Singleton
class DataStoreModelSelectionStore
    @Inject
    constructor(
        private val store: DataStore<Preferences>,
    ) : ModelSelectionStore {
        override suspend fun readFavorites(): List<String> = decodeFavorites(store.safeData().first()[MODEL_FAVORITES])

        override suspend fun writeFavorites(favorites: List<String>) {
            store.edit { it[MODEL_FAVORITES] = encodeFavorites(favorites) }
        }
    }
