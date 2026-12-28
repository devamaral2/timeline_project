import { MAQUINA_DA_ANA, MAQUINA_PROPRIA, MARCA, type Credenciais, type Mundo } from "./mundo";

/** Os identificadores que um pedido pode levar. Cada nome existe em dois conjuntos: o da Ana e o do que nao existe. */
export interface Ids {
  tarefa: string;
  artefato: string;
  treino: string;
  alimento: string;
  recorrencia: string;
  projeto: string;
  execucao: string;
  pedido: string;
  thread: string;
  agendada: string;
  sessaoLocal: string;
  conversaLocal: string;
  deploy: string;
  relatoDeDeploy: string;
  transcricao: string;
  arrendamento: string;
  chaveDeAcesso: string;
  conexao: string;
  agente: string;
  apiPersonalizada: string;
  /** A skill que a dona instalou (ADR 0097). */
  skill: string;
  /** O computador da dona na lista dela (spec #501). */
  maquina: string;
  /** A conversa da dona com um modelo do computador, que o web abriu (ADR 0093), e a ordem que ela deixou esperando o app. */
  conversaDoComputador: string;
  ordem: string;
  /** O turno que abriu essa conversa: e o id da conversa para o programa que escreve a resposta (ADR 0100). */
  turnoDoComputador: string;
  /** A execucao de uma conversa da dona que parou numa pergunta com opcoes. */
  pergunta: string;
  /** O pedido de aprovacao de uma escrita da dona, de `execucao` e `thread` (ADR 0095). */
  pedidoDeEscrita: string;
  /** A propria dona, para o pedido que se diz dela. */
  pessoa: string;
}

/** O que e do proprio Bruno: serve para pedir o que e da Ana por um campo do corpo de um recurso dele. */
export interface Meus {
  userId: string;
  /** A chave de acesso inteira dele, que so a porta interna recebe no corpo. */
  chave: string;
  tarefa: string;
  artefato: string;
  recorrencia: string;
  projeto: string;
  agendada: string;
  pedido: string;
  /** O computador proprio dele, com o modelo pronto: de onde ele manda mensagem pedindo, por um campo, o que e da Ana. */
  maquina: string;
}

const AUSENTE = (letra: string) => `01ZZZZZZZZZZZZZZZZZZZZZZ${letra}Z`;

export const INEXISTENTES: Ids = {
  tarefa: AUSENTE("A"),
  artefato: AUSENTE("B"),
  treino: AUSENTE("C"),
  recorrencia: AUSENTE("D"),
  alimento: AUSENTE("R"),
  projeto: AUSENTE("E"),
  execucao: AUSENTE("F"),
  pedido: AUSENTE("G"),
  thread: AUSENTE("H"),
  agendada: AUSENTE("J"),
  sessaoLocal: "sessao-que-nao-existe",
  conversaLocal: AUSENTE("K"),
  deploy: AUSENTE("M"),
  relatoDeDeploy: "deploy-que-nao-existe",
  transcricao: AUSENTE("N"),
  arrendamento: `${AUSENTE("P")}:1`,
  chaveDeAcesso: AUSENTE("Q"),
  conexao: "conexao-que-nao-existe",
  agente: AUSENTE("S"),
  apiPersonalizada: "custom-que-nao-existe",
  skill: AUSENTE("V"),
  maquina: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  conversaDoComputador: AUSENTE("W"),
  ordem: "999999",
  turnoDoComputador: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  pergunta: AUSENTE("T"),
  pedidoDeEscrita: AUSENTE("X"),
  pessoa: AUSENTE("V"),
};

export const AGENDAMENTO = {
  mode: "repeat", date: "2027-06-01", time: "08:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo",
} as const;

export const REGRA = { frequency: "daily", interval: 1, timeOfDay: "08:00", timeZone: "America/Sao_Paulo", startsOn: "2026-07-01" } as const;

export const RELATO_DE_DEPLOY = (texto: string) => ({
  commit: "abc123", message: texto, trigger: "manual", startedAt: "2026-07-01T10:00:00Z", finishedAt: null, status: "running", conclusion: null,
  sessions: [{ id: "s1", title: texto, steps: [{ id: "unit", name: texto, state: "running", light: false, startedAt: null, finishedAt: null, note: null, logBytes: 0 }] }],
});

/** O que o programa dos modelos escreve numa conversa: a resposta de um turno que a pessoa pediu ao computador dele. */
export const RELATO_DO_TURNO = (maquina: string, turno: string) => ({
  program: "local-model", machineId: maquina, turns: [{ id: turno, message: "do bruno", status: "completed", model: "Bonsai 2 4B", answer: "do bruno" }],
});

/** O modelo que o computador dela relata pronto: o do catalogo do app, que o web escolhe. */
export const MODELO_PRONTO = {
  id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520, fit: "good", state: "ready", downloadedBytes: null, failure: null,
} as const;
/** O id do primeiro envio da Ana ao computador dela: o UUID que o cliente sorteia. */
export const TURNO_DA_ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** O cadastro de uma API de modelos fora do catalogo (ADR 0098). Nada a chama: ninguem salva a chave dela. */
export const API_PERSONALIZADA = (nome: string) => ({ name: nome, baseUrl: "https://models.example.com/v1", api: "openai-completions", models: [{ id: "modelo" }] }) as const;

export const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

async function criar<T>(mundo: Mundo, metodo: string, caminho: string, cabecalhos: Record<string, string>, corpo?: unknown): Promise<T> {
  const resposta = await mundo.pedir(metodo, caminho, cabecalhos, corpo);
  if (resposta.status >= 300) throw new Error(`${metodo} ${caminho} respondeu ${resposta.status}: ${resposta.corpo}`);
  return (resposta.corpo ? JSON.parse(resposta.corpo) : undefined) as T;
}

/** Cria, pelo gateway, um de cada recurso da Ana, todos com a marca dela. */
export async function dadosDaAna(mundo: Mundo): Promise<Omit<Ids, "pergunta">> {
  const { ana } = mundo;
  const s = ana.sessao;
  const { id: projeto } = await criar<{ id: string }>(mundo, "POST", "/api/projects", s, { name: MARCA });
  const { taskId: tarefa } = await criar<{ taskId: string }>(mundo, "POST", "/api/tasks", s, { name: MARCA, projectId: projeto, tags: [MARCA] });
  const { artifactId: artefato } = await criar<{ artifactId: string }>(mundo, "POST", "/api/artifacts", s, {
    name: MARCA, data: { body: MARCA }, projectId: projeto, taskIds: [tarefa], tags: [MARCA],
  });
  const { artifactId: treino } = await criar<{ artifactId: string }>(mundo, "POST", "/api/tasks/workout", s, {
    type: "walking_running", activity: "walking", startedAt: "2026-07-01T10:00:00-03:00", durationSeconds: 600, route: [[-23.5, -46.6], [-23.51, -46.61]],
  });
  const { artifactId: alimento } = await criar<{ artifactId: string }>(mundo, "POST", "/api/artifacts", s, { name: MARCA, type: "food", data: { inputText: MARCA } });
  const { recurrenceId: recorrencia } = await criar<{ recurrenceId: string }>(mundo, "POST", "/api/recurrences", s, { ...REGRA, template: { name: MARCA } });
  const { id: execucao } = await criar<{ id: string }>(mundo, "POST", "/api/agent-runs", { ...s, "idempotency-key": "dados-execucao" }, { prompt: MARCA, projectId: projeto });
  const { requestId: pedido } = await criar<{ requestId: string }>(mundo, "POST", "/api/requests", s, { userId: ana.userId, text: MARCA });
  const { items } = await criar<{ items: Array<{ id: string }> }>(mundo, "GET", "/api/threads", s);
  const thread = items[0]!.id;
  const { taskId: agendada } = await criar<{ taskId: string }>(mundo, "POST", "/api/requests/scheduled", s, { name: MARCA, description: MARCA, schedule: AGENDAMENTO });
  const sessaoLocal = "sessao-da-ana";
  const { taskId: conversaLocal } = await criar<{ taskId: string }>(mundo, "PUT", `/api/requests/local/${sessaoLocal}`, s, {
    program: "claude", projectId: projeto, title: MARCA, turns: [{ id: "turno-1", message: MARCA, status: "completed", answer: MARCA }],
  });
  const relatoDeDeploy = "deploy-da-ana";
  const { taskId: deploy } = await criar<{ taskId: string }>(mundo, "PUT", `/api/deploy-report/runs/${relatoDeDeploy}`, ana.deploy, RELATO_DE_DEPLOY(MARCA));
  await criar(mundo, "PUT", `/api/deploy-report/runs/${relatoDeDeploy}/steps/unit/log`, ana.deploy, { offset: 0, bytes: 3, text: "ok\n" });
  await criar(mundo, "POST", "/api/tasks/transcription-requests", s, { url: VIDEO });
  const reserva = await criar<{ requestId: string; leaseToken: string }>(mundo, "POST", "/api/transcription-worker/next", ana.transcricao);
  const { id: agente } = await criar<{ id: string }>(mundo, "POST", "/api/ai/agents", s, { name: MARCA, icon: "bot", when: MARCA, how: MARCA });
  const { id: apiPersonalizada } = await criar<{ id: string }>(mundo, "POST", "/api/ai/custom-providers", s, API_PERSONALIZADA(MARCA));
  const { skill } = await criar<{ skill: { id: string } }>(mundo, "POST", "/api/ai/skills", s, { source: "ana/skills", commit: "a".repeat(40), path: "skill-da-ana" });
  const maquina = MAQUINA_DA_ANA;
  await criar(mundo, "PUT", `/api/ai/machines/${maquina}`, s, {
    name: MARCA, os: "linux", appVersion: "0.1.0", programs: [{ program: "claude", state: "ready", version: "2.1.88" }], handledRequestId: 0,
    models: [
      { id: "modelo-da-ana", name: MARCA, company: MARCA, companyId: "empresa", bytes: 1000, fit: "good", state: "available", downloadedBytes: null, failure: null },
      MODELO_PRONTO,
    ],
  });
  // Um turno pedido de longe a um modelo pronto: a conversa que o web abre e a ordem que espera o app (o aceite e a leitura a usam).
  const { requestId: conversaDoComputador } = await criar<{ requestId: string }>(mundo, "POST", `/api/ai/machines/${maquina}/turns`, s, {
    id: TURNO_DA_ANA, modelId: MODELO_PRONTO.id, message: MARCA, projectId: projeto,
  });
  // O long poll acaba sozinho; o `pedir` do mundo cancela o stream, entao a ordem se le aqui, pelo mesmo gateway.
  const ordens = await (await fetch(`${mundo.auth.url}/api/ai/machines/${maquina}/orders`, { headers: s, signal: AbortSignal.timeout(20_000) })).text();
  const ordem = /^id: (\d+)$/m.exec(ordens)?.[1];
  if (!ordem) throw new Error(`a ordem da Ana nao foi entregue: ${JSON.stringify(ordens)}`);
  // Um repositorio em que o agente dela trabalha sozinho (ADR 0095). O GitHub do teste nao responde: vale a confirmacao.
  await criar(mundo, "PUT", `/api/ai/repositories/ana/${MARCA}`, s, { confirmed: true });
  // Um "sempre permitir" dela: `issue.create` em `ana/app`, num pedido de outra execucao que nao e o que os casos decidem.
  const { id: daPermissao } = await criar<{ id: string }>(mundo, "POST", "/api/agent-runs", { ...s, "idempotency-key": "dados-permissao" }, { prompt: MARCA, projectId: projeto });
  await criar(mundo, "POST", `/api/external-writes/${await mundo.reter(ana, daPermissao, thread)}/permission`, s, { confirmed: true });
  return {
    tarefa, artefato, treino, alimento, recorrencia, projeto, execucao, pedido, thread, agendada, sessaoLocal, conversaLocal, deploy, relatoDeDeploy,
    transcricao: reserva.requestId,
    arrendamento: reserva.leaseToken,
    chaveDeAcesso: ana.chaveId,
    // Sem o Composio no teste nao ha conexao a criar.
    conexao: "conexao-da-ana",
    agente,
    apiPersonalizada,
    skill: skill.id,
    maquina,
    conversaDoComputador,
    ordem,
    turnoDoComputador: TURNO_DA_ANA,
    pedidoDeEscrita: await mundo.reter(ana, execucao, thread),
    pessoa: ana.userId,
  };
}

let proprios = 0;

/** Uma tarefa, uma nota, uma serie e um projeto novos da pessoa: o que ela edita para pedir, por um campo, o que e de outra. */
export async function recursosDe(mundo: Mundo, pessoa: Credenciais): Promise<Omit<Meus, "userId" | "chave" | "pedido" | "agendada" | "maquina">> {
  const s = pessoa.sessao;
  const nome = `proprio ${++proprios}`;
  const { id: projeto } = await criar<{ id: string }>(mundo, "POST", "/api/projects", s, { name: nome });
  const { taskId: tarefa } = await criar<{ taskId: string }>(mundo, "POST", "/api/tasks", s, { name: nome });
  const { artifactId: artefato } = await criar<{ artifactId: string }>(mundo, "POST", "/api/artifacts", s, { name: nome, data: { body: nome } });
  const { recurrenceId: recorrencia } = await criar<{ recurrenceId: string }>(mundo, "POST", "/api/recurrences", s, { ...REGRA, template: { name: nome } });
  return { tarefa, artefato, recorrencia, projeto };
}

export async function meusDe(mundo: Mundo, pessoa: Credenciais): Promise<Meus> {
  const { requestId: pedido } = await criar<{ requestId: string }>(mundo, "POST", "/api/requests", pessoa.sessao, { userId: pessoa.userId, text: "pedido proprio" });
  const { taskId: agendada } = await criar<{ taskId: string }>(mundo, "POST", "/api/requests/scheduled", pessoa.sessao, { name: "propria", description: "propria", schedule: AGENDAMENTO });
  await criar(mundo, "PUT", `/api/ai/machines/${MAQUINA_PROPRIA}`, pessoa.sessao, {
    name: "propria", os: "linux", appVersion: "0.1.0", programs: [], handledRequestId: 0, models: [MODELO_PRONTO],
  });
  return { userId: pessoa.userId, chave: pessoa.chave.authorization!.replace("Bearer ", ""), pedido, agendada, maquina: MAQUINA_PROPRIA, ...(await recursosDe(mundo, pessoa)) };
}
