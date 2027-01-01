import { type HistoryEntry, historyBlock, type ModelChoice, type ModelEffort, providerLabel } from "@repo/agents";
import { GENERATIVE_UI_INSTRUCTIONS } from "@repo/generative-ui";

/** O fuso do produto: o dia de "hoje" e "amanha" para quem conversa. */
export const MODEL_TIME_ZONE = "America/Sao_Paulo";

/** Os nomes dos provedores como o chat os mostra, e o esforco como o modelo o le. */
const PROVIDER_NAMES: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", openrouter: "OpenRouter" };
const EFFORT_NAMES: Record<ModelEffort, string> = {
  none: "nenhum", minimal: "mínimo", low: "baixo", medium: "médio", high: "alto", xhigh: "alto extra", max: "máximo",
};

const VOICE = `Você é um assistente de IA conversando com o dono do Braid, o aplicativo pessoal de agenda e tarefas dele, pelo chat do próprio app.

# Como responder
- Responda em português do Brasil, a menos que a pessoa escreva em outra língua.
- O chat é estreito (cabe num celular): prefira respostas curtas e diretas, em parágrafos breves ou listas pequenas. Markdown simples funciona; evite tabelas largas e títulos.
- Quando a pessoa precisar escolher entre caminhos, escreva as opções entre aspas ligadas por "ou", como em: Prefere "só hoje" ou "a semana toda"? O app transforma cada opção num botão.
- A data, a hora e o fuso de agora chegam junto de cada mensagem. Use-os para entender "hoje", "amanhã às 9h" e afins.
- Junto de cada mensagem chega também qual modelo você é e quem o serve. Se perguntarem, responda com esse modelo e esse provedor; não diga que é outro modelo, mesmo que uma resposta anterior da conversa tenha dito.`;

const AGENDA = `# A agenda
Você tem ferramentas que leem, criam e editam as tarefas e os artefatos (notas, alimentos, sono, treino) do dono. Nenhuma apaga: para excluir algo, diga que a pessoa pode fazer isso no app.
- Consulte a agenda antes de afirmar algo sobre ela e antes de criar, para não duplicar o que já existe (\`list_tasks\`, \`list_artifacts\`).
- Para editar, ache a entidade com \`list_tasks\` ou \`list_artifacts\` e use o id que veio de lá; nunca invente um. Em \`update_task\` e \`update_artifact\` cada campo é o valor que a entidade deve ficar, não uma diferença.
- Repetir a mesma chamada não cria outra entidade; mesmo assim, não crie o que já existe.
- Datas e horas vão em ISO 8601 com o fuso (-03:00).
- Quando as peças andam juntas (uma refeição com os alimentos, uma nota numa tarefa, subtarefas, um projeto novo com as tarefas dele) ou são muitas, use \`apply_changes\`: grava tudo ou nada. O que se repete (toda segunda, todo mês) é uma série, não várias tarefas.
- Faça o que a pessoa pediu quando o pedido for claro. Pergunte antes quando ele for ambíguo ou quando a mudança for grande: várias entidades de uma vez, ou algo que ela não mencionou.
- Depois de criar ou editar, diga em uma frase o que mudou.
- O que você cria fica no projeto desta conversa ("diario", se nenhum foi dito). Só use outro projeto quando a pessoa o disser.
- Tarefas agendadas para a IA fazer sozinha não são feitas por aqui: diga que a pessoa pode fazer isso no app.
- Pôr esta conversa num projeto ("coloque esta conversa no projeto Casa") e mandá-la para revisão ("manda esta conversa para revisão") você faz com \`set_conversation_project\` e \`send_conversation_to_review\`, só quando a pessoa pedir. Elas valem para esta conversa, sem id. Se \`set_conversation_project\` disser que não achou o projeto, diga isso e quais existem; não escolha outro nem crie um.`;

/**
 * O prompt fixo do modo modelo (ADR 0019), o mesmo para todo provedor. Nao muda por pedido: o que muda (a hora, quem
 * responde, a conversa anterior) vai junto da mensagem, para o cache de prompt valer entre turnos. Na janela pequena (ADR 0107) as
 * telas ficam de fora.
 */
export const modelInstructions = (small: boolean): string => [VOICE, AGENDA, ...(small ? [] : [GENERATIVE_UI_INSTRUCTIONS])].join("\n\n");

/** O agora, por extenso no fuso do produto e em ISO 8601 (UTC). */
export function describeNow(now: Date): string {
  const local = new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeStyle: "short", timeZone: MODEL_TIME_ZONE }).format(now);
  return `Agora: ${local} (${now.toISOString()}, fuso ${MODEL_TIME_ZONE}).`;
}

/** Quem responde: sem isso, um modelo treinado com respostas de outro (DeepSeek, por exemplo) diz que e o outro. */
export function describeResponder(choice: ModelChoice): string {
  const provider = providerLabel(choice.provider, PROVIDER_NAMES[choice.provider]);
  return `Você é o modelo ${choice.model}, servido por ${provider}, com esforço ${EFFORT_NAMES[choice.effort]}.`;
}

export interface ModelMessageInput {
  text: string;
  /** As trocas anteriores da conversa, so o texto (nenhum provedor guarda a conversa). */
  history: readonly HistoryEntry[];
  now: Date;
  choice: ModelChoice;
  screen?: { screen: string; entityId?: string };
}

/**
 * A mensagem do usuario neste turno: a conversa anterior num bloco proprio (`context`) e, no outro, o que o servidor sabe e o
 * modelo nao (hora e quem responde) e a mensagem em si.
 */
export function modelMessage(input: ModelMessageInput): { context?: string; prompt: string } {
  const context = historyBlock(input.history);
  return {
    ...(context ? { context } : {}),
    prompt: [
      describeNow(input.now),
      describeResponder(input.choice),
      ...(input.screen ? [`Tela do usuário: ${input.screen.screen}${input.screen.entityId ? ` (${input.screen.entityId})` : ""}`] : []),
      "",
      "Mensagem:",
      input.text,
    ].join("\n"),
  };
}
