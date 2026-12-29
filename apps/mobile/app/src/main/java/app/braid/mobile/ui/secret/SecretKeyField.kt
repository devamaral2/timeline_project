package app.braid.mobile.ui.secret

import android.view.View
import android.view.inputmethod.EditorInfo
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentDataType
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.compose.ui.semantics.contentDataType
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.braid.mobile.core.designsystem.BraidMonoFont
import app.braid.mobile.core.designsystem.braidTokens
import java.util.WeakHashMap

private val FieldCorner = RoundedCornerShape(4.dp)
private const val DISABLED_ALPHA = 0.6f

/**
 * O campo de uma chave ou de outro segredo que se cola e não volta a ser mostrado. Escondido como senha (o que também
 * impede copiar e recortar), sem correção nem sugestão, com o teclado avisado para não aprender o que passa por ele e
 * fora do preenchimento automático (um gerenciador de senhas não o oferece para guardar). Quem chama guarda o [value] só
 * na memória (ver [SecretDraft]).
 */
@Composable
fun SecretKeyField(
    value: String,
    onValueChange: (String) -> Unit,
    description: String,
    onDone: () -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    enabled: Boolean = true,
    shape: Shape = FieldCorner,
    minHeight: Dp = 44.dp,
    /** A borda na cor de erro: o que está no campo não foi aceito. */
    invalid: Boolean = false,
) {
    val scheme = MaterialTheme.colorScheme
    val tokens = braidTokens()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    OutOfAutofill()
    WithoutKeyboardLearning {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            enabled = enabled,
            singleLine = true,
            interactionSource = interaction,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions =
                KeyboardOptions(
                    capitalization = KeyboardCapitalization.None,
                    autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Password,
                    imeAction = ImeAction.Done,
                ),
            keyboardActions = KeyboardActions(onDone = { onDone() }),
            textStyle =
                MaterialTheme.typography.bodyLarge.copy(
                    fontFamily = BraidMonoFont,
                    fontSize = 13.sp,
                    color = scheme.onBackground,
                ),
            cursorBrush = SolidColor(tokens.brand),
            modifier =
                modifier
                    .fillMaxWidth()
                    .alpha(if (enabled) 1f else DISABLED_ALPHA)
                    .semantics {
                        contentDescription = description
                        contentDataType = ContentDataType.None
                    },
            decorationBox = { inner ->
                Box(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = minHeight)
                        .background(scheme.surface, shape)
                        .border(
                            if (focused) 2.dp else 1.dp,
                            when {
                                invalid -> scheme.error
                                focused -> tokens.brand
                                else -> scheme.outline
                            },
                            shape,
                        ).padding(horizontal = 12.dp, vertical = 8.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (value.isEmpty() && placeholder != null) {
                        Text(placeholder, color = tokens.faint, fontFamily = BraidMonoFont, fontSize = 13.sp, maxLines = 1)
                    }
                    inner()
                }
            },
        )
    }
}

/** Pede ao teclado que não aprenda o que for digitado aqui (`IME_FLAG_NO_PERSONALIZED_LEARNING`). */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun WithoutKeyboardLearning(content: @Composable () -> Unit) {
    val interceptor =
        remember {
            PlatformTextInputInterceptor { request, next ->
                next.startInputMethod(
                    PlatformTextInputMethodRequest { info ->
                        request.createInputConnection(info).also {
                            info.imeOptions = info.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                        }
                    },
                )
            }
        }
    InterceptPlatformTextInput(interceptor, content)
}

/** Quantos campos de segredo uma janela tem à vista e o que ela dizia ao preenchimento automático antes do primeiro. */
private class SecretWindow(
    val autofillBefore: Int,
    var fields: Int = 0,
)

/** Uma por janela: a de um diálogo é outra, e pode abrir com um campo de segredo já na tela de baixo. */
private val secretWindows = WeakHashMap<View, SecretWindow>()

/** Enquanto houver um campo de segredo, a janela dele fica fora do preenchimento automático do Android. */
@Composable
private fun OutOfAutofill() {
    val view = LocalView.current
    DisposableEffect(view) {
        val window = secretWindows.getOrPut(view) { SecretWindow(view.importantForAutofill) }
        window.fields++
        view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        onDispose {
            if (--window.fields == 0) {
                view.importantForAutofill = window.autofillBefore
                secretWindows.remove(view)
            }
        }
    }
}
