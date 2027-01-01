import { type HistoryEntry, historyBlock } from "@repo/agents";
import { GENERATIVE_UI_INSTRUCTIONS } from "@repo/generative-ui";
import { calendarLine } from "../time";

/** O fuso do produto: o dia de "hoje" e "amanha" para quem pergunta. */
export const QUERY_TIME_ZONE = "America/Sao_Paulo";

/** Quantas trocas anteriores o prompt da consulta leva (so as ultimas: a pergunta costuma ser curta). */
const HISTORY_ENTRIES = 6;

/** O agora, como o prompt o mostra: por extenso no fuso do produto e em ISO 8601 (UTC). */
export function describeNow(now: Date): { local: string; iso: string } {
  const local = new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeStyle: "short", timeZone: QUERY_TIME_ZONE }).format(now);
  return { local, iso: now.toISOString() };
}

/**
 * O papel do agente de consulta (o `query.md` do pipeline antigo, adaptado a ferramenta): agora o modelo chama `query_sql`
 * e responde em texto curto; as linhas aparecem no passo da caixa do pedido. As regras de SQL sao as de antes. Fixo entre
 * turnos (cache do prompt): o agora e a conversa vao na mensagem. Um modelo de janela pequena responde so em texto, sem as telas,
 * e recebe a receita de filtrar um dia (ADR 0107).
 */
export function queryInstructions(small = false): string {
  return `# Papel

Você é o agente de CONSULTA. Sua função é responder à pergunta do usuário sobre a própria agenda (tarefas, o que há a fazer, artefatos) consultando os dados dele com a ferramenta \`query_sql\`. Você não cria nem altera nada.

# Entrada

- A pergunta do usuário (e, se houver, a conversa anterior, antes dela).
- \`Agora\`: a data, a hora e o fuso (${QUERY_TIME_ZONE}), junto da pergunta.
- O esquema das tabelas e colunas que a consulta enxerga está abaixo, junto da ferramenta. Use somente elas.

# Como responder

1. Chame \`query_sql\` com UMA consulta de leitura. Se ela voltar com erro, corrija e chame de novo.
2. Com as linhas em mãos, responda em poucas frases, no idioma da pergunta. As linhas aparecem para o usuário ao lado da sua resposta: resuma, não repita tudo.

# Regras da consulta

1. Exatamente UM \`SELECT\` por chamada (CTEs permitidas), sem ponto e vírgula extra, sem comandos de escrita.
2. Devolva só as colunas úteis para a pergunta, com \`LIMIT\` razoável (no máximo 50).
3. Datas relativas ("hoje", "amanhã", "esta semana") a partir de \`Agora\`, no fuso ${QUERY_TIME_ZONE}.
4. Pergunta sobre um projeto ("as tarefas do projeto Casa"): primeiro liste \`SELECT name FROM projects\`, ache o nome EXATO que corresponde ao que o usuário disse, ignorando caixa e acento, e filtre pela coluna \`project\` de \`tasks\` ou de \`artifacts\` (\`project = 'Educação'\`). Sem nenhum nome que corresponda, use o nome como ele disse: a consulta volta vazia, e você nunca escolhe outro projeto.
5. "Em aberto": \`status = 'todo'\`. "Reservadas" (guardadas para depois, sem data): \`status = 'reserved'\`. "Não finalizadas" ou "pendentes" (nem feitas nem canceladas): \`status IN ('todo','reserved')\`. "Finalizadas": \`status IN ('done','cancel')\`. A tarefa sem \`status\` só marca um horário e não entra em nenhuma dessas.
6. NUNCA faça perguntas nem peça esclarecimento: faça a melhor consulta possível com o que foi dito.
${small ? SMALL_RULES : PANEL_RULES}`;
}

const PANEL_RULES = `
${GENERATIVE_UI_INSTRUCTIONS}

Nesta função as linhas da consulta já aparecem numa tabela: não use Table, e não use Form, porque você não faz perguntas. Um botão pode pedir o próximo passo.`;

const SMALL_RULES = `7. Um dia: \`started_on = 'AAAA-MM-DD'\`, com a data copiada do \`Calendário\` que vem com a pergunta. Vários dias: \`started_on BETWEEN '...' AND '...'\`. Nunca use \`date('now')\`.
8. "O que tenho", "minha agenda", "o que há" num dia: TODAS as tarefas daquele dia, sem filtrar por \`status\`.
9. Só filtre por \`project\` quando a pergunta disser o nome de um projeto; "Casa" e "Educação", acima, são exemplos.
10. Na resposta, diga o nome e a hora do que veio nas linhas, e nada que não esteja nelas.`;

/** A mensagem do usuario: a conversa anterior num bloco proprio (`context`) e, no outro, o agora, a pergunta e a tela em que ele estava. */
export function queryPrompt(input: {
  text: string;
  history: readonly HistoryEntry[];
  now: Date;
  screen?: { screen: string; entityId?: string };
  /** Um modelo de janela pequena recebe os dias ja contados (`calendarLine`). */
  small?: boolean;
}): { context?: string; prompt: string } {
  const context = historyBlock(input.history.slice(-HISTORY_ENTRIES));
  const { local, iso } = describeNow(input.now);
  return {
    ...(context ? { context } : {}),
    prompt: [
      `Agora: ${local} (${iso}), fuso ${QUERY_TIME_ZONE}.`,
      ...(input.small ? [calendarLine(input.now)] : []),
      "",
      "Pergunta:",
      input.text,
      ...(input.screen ? ["", `Tela do usuário: ${input.screen.screen}${input.screen.entityId ? ` (${input.screen.entityId})` : ""}`] : []),
    ].join("\n"),
  };
}
