package app.braid.mobile.data.session

import android.content.Context
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.UserNotAuthenticatedException
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.google.crypto.tink.Aead
import com.google.crypto.tink.aead.AeadConfig
import com.google.crypto.tink.aead.AeadKeyTemplates
import com.google.crypto.tink.integration.android.AndroidKeysetManager
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.serialization.SerializationException
import java.security.GeneralSecurityException
import java.security.InvalidKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.BadPaddingException
import javax.inject.Inject
import javax.inject.Singleton

private val Context.sessionDataStore: DataStore<Preferences> by preferencesDataStore(name = "braid_session")
private val ENCRYPTED_SESSION = stringPreferencesKey("encrypted_session")

private const val KEYSET_NAME = "braid_session_keyset"
private const val KEYSET_PREFERENCES = "braid_session_tink_prefs"
private const val READ_RETRIES = 3
private const val READ_RETRY_MILLIS = 300L
private const val MASTER_KEY_URI = "android-keystore://braid_session_master"

/** Só o envelope cifrado vai para o DataStore; token nenhum é gravado em claro. */
@Singleton
class DataStoreSessionStorage
    @Inject
    constructor(
        @param:ApplicationContext private val context: Context,
    ) : SessionStorage {
        private val cipher by lazy { SessionCipher(keystoreAead(context)) }

        override suspend fun read(): StoredSession? = (readResult() as? SessionReadResult.Present)?.session

        override suspend fun readResult(): SessionReadResult {
            val stored = context.sessionDataStore.data.first()[ENCRYPTED_SESSION] ?: return SessionReadResult.Absent
            // Falhas definitivas (chave perdida/invalidada, dado corrompido) viram Absent para permitir novo login;
            // falhas transitórias do Keystore com o aparelho bloqueado tentam novamente e devolvem Unavailable.
            for (attempt in 0..READ_RETRIES) {
                val result = runCatching { cipher.decrypt(stored) }
                result.onSuccess { return SessionReadResult.Present(it) }
                val error = result.exceptionOrNull()
                if (error != null && isPermanentSessionFailure(error)) {
                    return SessionReadResult.Absent
                }
                if (attempt < READ_RETRIES) delay(READ_RETRY_MILLIS)
            }
            return SessionReadResult.Unavailable
        }

        override suspend fun write(session: StoredSession) {
            val encrypted = cipher.encrypt(session)
            context.sessionDataStore.edit { it[ENCRYPTED_SESSION] = encrypted }
        }

        override suspend fun clear() {
            context.sessionDataStore.edit { it.remove(ENCRYPTED_SESSION) }
        }
    }

internal fun isPermanentSessionFailure(error: Throwable): Boolean =
    generateSequence(error) { it.cause }.any { cause ->
        cause is KeyPermanentlyInvalidatedException ||
            cause is AEADBadTagException ||
            cause is BadPaddingException ||
            (cause is InvalidKeyException && cause !is UserNotAuthenticatedException) ||
            cause is IllegalArgumentException ||
            cause is SerializationException ||
            (cause is GeneralSecurityException && cause.message == "decryption failed")
    }

private fun keystoreAead(context: Context): Aead {
    AeadConfig.register()
    return AndroidKeysetManager
        .Builder()
        .withSharedPref(context, KEYSET_NAME, KEYSET_PREFERENCES)
        .withKeyTemplate(AeadKeyTemplates.AES256_GCM)
        .withMasterKeyUri(MASTER_KEY_URI)
        .build()
        .keysetHandle
        .getPrimitive(Aead::class.java)
}
