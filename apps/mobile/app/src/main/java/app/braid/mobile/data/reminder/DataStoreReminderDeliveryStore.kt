package app.braid.mobile.data.reminder

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import app.braid.mobile.core.network.BraidJson
import app.braid.mobile.data.preferences.safeData
import app.braid.mobile.domain.reminder.ReminderDelivery
import app.braid.mobile.domain.reminder.ReminderDeliveryStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

private val LAST_DELIVERY = stringPreferencesKey("reminders_last_delivery")

@Serializable
private data class StoredDelivery(
    val name: String,
    val triggerAt: Long,
    val arrivedAt: Long,
    val opened: Boolean,
)

/** O último lembrete que chegou, no DataStore (`reminders_last_delivery`), em JSON; um valor ilegível vale nenhum. */
@Singleton
class DataStoreReminderDeliveryStore
    @Inject
    constructor(
        private val store: DataStore<Preferences>,
    ) : ReminderDeliveryStore {
        override val last: Flow<ReminderDelivery?> =
            store
                .safeData()
                .map { preferences ->
                    val raw = preferences[LAST_DELIVERY] ?: return@map null
                    val stored = runCatching { BraidJson.decodeFromString(StoredDelivery.serializer(), raw) }.getOrNull()
                    stored?.let {
                        ReminderDelivery(it.name, Instant.ofEpochMilli(it.triggerAt), Instant.ofEpochMilli(it.arrivedAt), it.opened)
                    }
                }.distinctUntilChanged()

        override suspend fun write(delivery: ReminderDelivery) {
            val stored =
                StoredDelivery(delivery.name, delivery.triggerAt.toEpochMilli(), delivery.arrivedAt.toEpochMilli(), delivery.opened)
            store.edit { it[LAST_DELIVERY] = BraidJson.encodeToString(StoredDelivery.serializer(), stored) }
        }
    }
