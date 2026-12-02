package app.braid.mobile.domain.task

/**
 * O matiz OKLCH reservado a cada tipo de tarefa de agente, o mesmo de
 * `AGENT_KIND_HUE` em `packages/theme`. Os tipos de pessoa (`common`, `meal`,
 * `training`, `sleep`) não têm matiz: só o trabalho delegado a um agente recebe
 * cor, e as tags continuam neutras.
 *
 * A luminosidade e o croma vêm do tema (`DarkTokens.kindLightness` e
 * companhia); a cor resolvida de cada tema vive em `Color.kt` e é conferida
 * contra as fixtures do web (`TaskRowFixturesTest`).
 */
fun agentKindHue(kind: TaskKind): Float? =
    when (kind) {
        TaskKind.Request -> 187.8f
        TaskKind.Chat -> 342f
        TaskKind.BuildRequest -> 212f
        TaskKind.ReviewRequest -> 38f
        TaskKind.SearchRequest -> 252f
        TaskKind.InquiryRequest -> 152f
        TaskKind.SaveContent -> 288f
        TaskKind.SaveContentWithTranscription -> 14f
        TaskKind.Cron -> 232.5f
        TaskKind.Step -> 220f
        TaskKind.Common, TaskKind.Meal, TaskKind.Sleep, TaskKind.Training -> null
    }
