package app.braid.mobile.ui.accesskeys

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle

/**
 * Copia [value]; diz se deu certo. Com [sensitive] (a chave, ou um texto que a contém), o Android 13+ não mostra o
 * conteúdo na prévia da área de transferência; antes disso a marca é ignorada.
 */
@SuppressLint("InlinedApi") // A constante é o texto do extra, embutido na compilação: não chama API nova.
internal fun copyToClipboard(
    context: Context,
    label: String,
    value: String,
    sensitive: Boolean,
): Boolean =
    runCatching {
        val manager = checkNotNull(context.getSystemService(ClipboardManager::class.java))
        val clip = ClipData.newPlainText(label, value)
        if (sensitive) {
            clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
        }
        manager.setPrimaryClip(clip)
    }.isSuccess
