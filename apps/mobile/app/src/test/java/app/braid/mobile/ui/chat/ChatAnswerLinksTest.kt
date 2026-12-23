package app.braid.mobile.ui.chat

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import app.braid.mobile.domain.markdown.MarkdownBlock
import app.braid.mobile.domain.markdown.parseMarkdown
import org.junit.Assert.assertEquals
import org.junit.Test

/** Os links de uma resposta do agente (chat): só o que o filtro deixa abrir vira link; o resto é texto. */
class ChatAnswerLinksTest {
    private fun answer(markdown: String): AnnotatedString {
        val paragraph = parseMarkdown(markdown).single() as MarkdownBlock.Paragraph
        return chatInlineText(paragraph.content, SpanStyle(), SpanStyle())
    }

    private fun AnnotatedString.links(): List<String> = getLinkAnnotations(0, length).map { (it.item as LinkAnnotation.Url).url }

    @Test
    fun `a web or mail link of an answer opens`() {
        assertEquals(listOf("https://braid.app/a"), answer("[site](https://braid.app/a)").links())
        assertEquals(listOf("http://braid.app/a"), answer("[site](http://braid.app/a)").links())
        assertEquals(listOf("mailto:ana@example.com"), answer("[escreva](mailto:ana@example.com)").links())
    }

    @Test
    fun `any other kind of link shows as text and opens nothing`() {
        val hrefs =
            listOf("intent://abrir#Intent;end", "javascript:alert", "file:///etc/hosts", "content://contatos/1", "tel:190", "/agenda")

        for (href in hrefs) {
            val text = answer("veja [aqui]($href) agora")
            assertEquals(href, "veja aqui agora", text.text)
            assertEquals(href, emptyList<String>(), text.links())
        }
    }

    @Test
    fun `a bare link that does not open keeps the whole address as text`() {
        val text = answer("[intent://abrir/algum/caminho/bem/longo](intent://abrir/algum/caminho/bem/longo)")

        assertEquals("intent://abrir/algum/caminho/bem/longo", text.text)
        assertEquals(emptyList<String>(), text.links())
    }
}
