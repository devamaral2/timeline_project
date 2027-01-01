// GERADO por scripts/mobile/generate-marks.ts — não edite
package app.braid.mobile.core.designsystem

import androidx.annotation.DrawableRes
import app.braid.mobile.R

/** O resumo dos desenhos do web de que este arquivo e os PNG `marca_*` saíram. */
const val MARKS_SOURCE = "395ae090a718672532bd0a2a9b8626d329a308b0a0d91b34ce35edf380a8ad33"

/** Um logo: o de cada tema e, o de uma cor só ([tinted]), pintado com a cor do texto. */
class BrandArt(
    @DrawableRes val light: Int,
    @DrawableRes val dark: Int,
    val tinted: Boolean = false,
)

val BRAND_ART: Map<String, BrandArt> =
    mapOf(
        "aion" to BrandArt(R.drawable.marca_aion, R.drawable.marca_aion, tinted = true),
        "amazon" to BrandArt(R.drawable.marca_amazon, R.drawable.marca_amazon),
        "anthropic" to BrandArt(R.drawable.marca_anthropic, R.drawable.marca_anthropic, tinted = true),
        "baidu" to BrandArt(R.drawable.marca_baidu, R.drawable.marca_baidu_escuro),
        "baseten" to BrandArt(R.drawable.marca_baseten, R.drawable.marca_baseten, tinted = true),
        "bytedance" to BrandArt(R.drawable.marca_bytedance, R.drawable.marca_bytedance),
        "cerebras" to BrandArt(R.drawable.marca_cerebras, R.drawable.marca_cerebras_escuro),
        "claude" to BrandArt(R.drawable.marca_claude, R.drawable.marca_claude),
        "cohere" to BrandArt(R.drawable.marca_cohere, R.drawable.marca_cohere_escuro),
        "composio" to BrandArt(R.drawable.marca_composio, R.drawable.marca_composio, tinted = true),
        "deepseek" to BrandArt(R.drawable.marca_deepseek, R.drawable.marca_deepseek),
        "elorian" to BrandArt(R.drawable.marca_elorian, R.drawable.marca_elorian, tinted = true),
        "fireworks" to BrandArt(R.drawable.marca_fireworks, R.drawable.marca_fireworks_escuro),
        "gemini" to BrandArt(R.drawable.marca_gemini, R.drawable.marca_gemini),
        "grok" to BrandArt(R.drawable.marca_grok, R.drawable.marca_grok, tinted = true),
        "groq" to BrandArt(R.drawable.marca_groq, R.drawable.marca_groq, tinted = true),
        "huggingface" to BrandArt(R.drawable.marca_huggingface, R.drawable.marca_huggingface),
        "ibm" to BrandArt(R.drawable.marca_ibm, R.drawable.marca_ibm, tinted = true),
        "moonshot-kimi" to BrandArt(R.drawable.marca_moonshot_kimi, R.drawable.marca_moonshot_kimi_escuro),
        "kt" to BrandArt(R.drawable.marca_kt, R.drawable.marca_kt),
        "ling" to BrandArt(R.drawable.marca_ling, R.drawable.marca_ling, tinted = true),
        "liquid" to BrandArt(R.drawable.marca_liquid, R.drawable.marca_liquid, tinted = true),
        "longcat" to BrandArt(R.drawable.marca_longcat, R.drawable.marca_longcat_escuro),
        "mais" to BrandArt(R.drawable.marca_mais, R.drawable.marca_mais, tinted = true),
        "meta" to BrandArt(R.drawable.marca_meta, R.drawable.marca_meta),
        "microsoft" to BrandArt(R.drawable.marca_microsoft, R.drawable.marca_microsoft),
        "minimax" to BrandArt(R.drawable.marca_minimax, R.drawable.marca_minimax),
        "mistral" to BrandArt(R.drawable.marca_mistral, R.drawable.marca_mistral),
        "moonshot" to BrandArt(R.drawable.marca_moonshot, R.drawable.marca_moonshot, tinted = true),
        "motif" to BrandArt(R.drawable.marca_motif, R.drawable.marca_motif, tinted = true),
        "nvidia" to BrandArt(R.drawable.marca_nvidia, R.drawable.marca_nvidia),
        "openai" to BrandArt(R.drawable.marca_openai, R.drawable.marca_openai, tinted = true),
        "opencode" to BrandArt(R.drawable.marca_opencode, R.drawable.marca_opencode, tinted = true),
        "openrouter" to BrandArt(R.drawable.marca_openrouter, R.drawable.marca_openrouter, tinted = true),
        "particle" to BrandArt(R.drawable.marca_particle, R.drawable.marca_particle),
        "perceptron" to BrandArt(R.drawable.marca_perceptron, R.drawable.marca_perceptron, tinted = true),
        "prism" to BrandArt(R.drawable.marca_prism, R.drawable.marca_prism),
        "qwen" to BrandArt(R.drawable.marca_qwen, R.drawable.marca_qwen_escuro),
        "radius" to BrandArt(R.drawable.marca_radius, R.drawable.marca_radius, tinted = true),
        "radixark" to BrandArt(R.drawable.marca_radixark, R.drawable.marca_radixark),
        "recursive" to BrandArt(R.drawable.marca_recursive, R.drawable.marca_recursive_escuro),
        "reflection" to BrandArt(R.drawable.marca_reflection, R.drawable.marca_reflection, tinted = true),
        "reka" to BrandArt(R.drawable.marca_reka, R.drawable.marca_reka, tinted = true),
        "relace" to BrandArt(R.drawable.marca_relace, R.drawable.marca_relace, tinted = true),
        "sakana" to BrandArt(R.drawable.marca_sakana, R.drawable.marca_sakana),
        "scaledown" to BrandArt(R.drawable.marca_scaledown, R.drawable.marca_scaledown),
        "stepfun" to BrandArt(R.drawable.marca_stepfun, R.drawable.marca_stepfun),
        "tencent" to BrandArt(R.drawable.marca_tencent, R.drawable.marca_tencent_escuro),
        "thinking" to BrandArt(R.drawable.marca_thinking, R.drawable.marca_thinking),
        "together" to BrandArt(R.drawable.marca_together, R.drawable.marca_together),
        "typesafe" to BrandArt(R.drawable.marca_typesafe, R.drawable.marca_typesafe, tinted = true),
        "upstage" to BrandArt(R.drawable.marca_upstage, R.drawable.marca_upstage),
        "vercel" to BrandArt(R.drawable.marca_vercel, R.drawable.marca_vercel, tinted = true),
        "xiaomi" to BrandArt(R.drawable.marca_xiaomi, R.drawable.marca_xiaomi, tinted = true),
        "zai" to BrandArt(R.drawable.marca_zai, R.drawable.marca_zai, tinted = true),
    )

/** Os ícones dos agentes, da Conversa e do Roteador: traços num quadro de 24. */
val AGENT_ICONS: Map<String, List<SvgPart>> =
    mapOf(
        "conversation" to
            listOf(
                SvgPart(
                    "M12 4c4.7 0 8.5 3.3 8.5 7.4s-3.8 7.4-8.5 7.4c-1.2 0-2.4-.2-3.4-.6L4 20l1.4-3.9c-1.2-1.3-1.9-2.9-1.9-4.7C3.500 7.300 7.300 4 12 4z",
                ),
                SvgPart("M8.500 11.500h.01"),
                SvgPart("M12 11.500h.01"),
                SvgPart("M15.500 11.500h.01"),
            ),
        "router" to
            listOf(
                SvgPart(svgCircle(4.6f, 12f, 2.1f)),
                SvgPart("M6.700 12h10.600"),
                SvgPart("M9 12c4 0 2.800-6.500 8.300-6.500"),
                SvgPart("M9 12c4 0 2.800 6.500 8.300 6.500"),
                SvgPart(svgCircle(19.4f, 5.5f, 2.1f)),
                SvgPart(svgCircle(19.4f, 12f, 2.1f)),
                SvgPart(svgCircle(19.4f, 18.5f, 2.1f)),
            ),
        "code" to
            listOf(
                SvgPart("m7.500 7-5 5 5 5"),
                SvgPart("m16.500 7 5 5-5 5"),
                SvgPart("m13.800 4.800-3.600 14.400"),
            ),
        "search" to
            listOf(
                SvgPart(svgCircle(10.4f, 10.4f, 7.4f)),
                SvgPart("M3 10.400h14.800"),
                SvgPart(
                    "M10.400 3c2.300 2 3.300 4.500 3.300 7.400s-1 5.400-3.300 7.400c-2.300-2-3.300-4.500-3.300-7.400s1-5.400 3.300-7.400z",
                ),
                SvgPart("m15.800 15.800 5.200 5.200"),
            ),
        "glasses" to
            listOf(
                SvgPart(svgCircle(6.4f, 15.2f, 3.7f)),
                SvgPart(svgCircle(17.6f, 15.2f, 3.7f)),
                SvgPart("M10.100 14.600c1.200-.9 2.600-.9 3.800 0"),
                SvgPart("M2.700 15.200 4.700 7c.3-1.200 1-1.800 2.300-1.800"),
                SvgPart("M21.300 15.200 19.300 7c-.3-1.200-1-1.800-2.300-1.800"),
            ),
        "shield" to
            listOf(
                SvgPart(
                    "M12 2.800c2.300 1.700 4.800 2.600 7.700 2.700v6.300c0 4.700-3 7.900-7.700 9.400-4.700-1.500-7.700-4.700-7.700-9.400V5.500c2.900-.1 5.400-1 7.700-2.700z",
                ),
                SvgPart("m8.600 12 2.400 2.400 4.500-4.700"),
            ),
        "bot" to
            listOf(
                SvgPart(svgRect(4.2f, 9f, 15.6f, 11.2f, 3.8f)),
                SvgPart("M9.200 13.600v2"),
                SvgPart("M14.800 13.600v2"),
                SvgPart("M12 9V6.200"),
                SvgPart(svgCircle(12f, 4.4f, 1.8f)),
            ),
        "lightbulb" to
            listOf(
                SvgPart("M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"),
                SvgPart("M9 18h6"),
                SvgPart("M10 22h4"),
            ),
        "apple" to
            listOf(
                SvgPart("M12 6.528V3a1 1 0 0 1 1-1h0"),
                SvgPart(
                    "M18.237 21A15 15 0 0 0 22 11a6 6 0 0 0-10-4.472A6 6 0 0 0 2 11a15.1 15.1 0 0 0 3.763 10 3 3 0 0 0 3.648.648 5.5 5.5 0 0 1 5.178 0A3 3 0 0 0 18.237 21",
                ),
            ),
        "wallet" to
            listOf(
                SvgPart("M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"),
                SvgPart("M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"),
            ),
        "house" to
            listOf(
                SvgPart("M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"),
                SvgPart("M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"),
            ),
        "heart-pulse" to
            listOf(
                SvgPart(
                    "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5",
                ),
                SvgPart("M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"),
            ),
        "dumbbell" to
            listOf(
                SvgPart(
                    "M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z",
                ),
                SvgPart("m2.5 21.5 1.4-1.4"),
                SvgPart("m20.1 3.9 1.4-1.4"),
                SvgPart(
                    "M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z",
                ),
                SvgPart("m9.6 14.4 4.8-4.8"),
            ),
        "book-open" to
            listOf(
                SvgPart("M12 7v14"),
                SvgPart(
                    "M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
                ),
            ),
        "graduation-cap" to
            listOf(
                SvgPart(
                    "M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z",
                ),
                SvgPart("M22 10v6"),
                SvgPart("M6 12.5V16a6 3 0 0 0 12 0v-3.5"),
            ),
        "plane" to
            listOf(
                SvgPart(
                    "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",
                ),
            ),
        "car" to
            listOf(
                SvgPart(
                    "M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2",
                ),
                SvgPart(svgCircle(7f, 17f, 2f)),
                SvgPart("M9 17h6"),
                SvgPart(svgCircle(17f, 17f, 2f)),
            ),
        "shopping-cart" to
            listOf(
                SvgPart(svgCircle(8f, 21f, 1f)),
                SvgPart(svgCircle(19f, 21f, 1f)),
                SvgPart("M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"),
            ),
        "calendar-days" to
            listOf(
                SvgPart("M8 2v4"),
                SvgPart("M16 2v4"),
                SvgPart(svgRect(3f, 4f, 18f, 18f, 2f)),
                SvgPart("M3 10h18"),
                SvgPart("M8 14h.01"),
                SvgPart("M12 14h.01"),
                SvgPart("M16 14h.01"),
                SvgPart("M8 18h.01"),
                SvgPart("M12 18h.01"),
                SvgPart("M16 18h.01"),
            ),
        "mail" to
            listOf(
                SvgPart("m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"),
                SvgPart(svgRect(2f, 4f, 20f, 16f, 2f)),
            ),
        "pen-line" to
            listOf(
                SvgPart("M13 21h8"),
                SvgPart(
                    "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
                ),
            ),
        "chart-line" to
            listOf(
                SvgPart("M3 3v16a2 2 0 0 0 2 2h16"),
                SvgPart("m19 9-5 5-4-4-3 3"),
            ),
        "scale" to
            listOf(
                SvgPart("M12 3v18"),
                SvgPart("m19 8 3 8a5 5 0 0 1-6 0zV7"),
                SvgPart("M3 7h1a17 17 0 0 0 8-2 17 17 0 0 0 8 2h1"),
                SvgPart("m5 8 3 8a5 5 0 0 1-6 0zV7"),
                SvgPart("M7 21h10"),
            ),
        "wrench" to
            listOf(
                SvgPart(
                    "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z",
                ),
            ),
        "music" to
            listOf(
                SvgPart("M9 18V5l12-2v13"),
                SvgPart(svgCircle(6f, 18f, 3f)),
                SvgPart(svgCircle(18f, 16f, 3f)),
            ),
        "paw-print" to
            listOf(
                SvgPart(svgCircle(11f, 4f, 2f)),
                SvgPart(svgCircle(18f, 8f, 2f)),
                SvgPart(svgCircle(20f, 16f, 2f)),
                SvgPart("M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"),
            ),
    )
