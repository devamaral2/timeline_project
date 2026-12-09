import { Logger } from "../../common/logger";
import type { AgentProfileName, ModelSelection } from "@repo/contracts";
import { LlmUnavailableError } from "../agent/errors/agent.errors";
import { isChatKind, isScheduledRunKind } from "../../domain";
import { isAccepted, JevUnavailableError, type JevClient, type JevResult } from "./jev.client";
import type { CandidateQuery } from "./request-candidates";
import type { ConversationActions } from "./conversation-actions";
import { dispatchConfig, type ChoiceQuestion } from "./request-config";
import { askedAt, type DispatchRecord, type NewStep, type RequestRecord, type RequestStore } from "./request-store";
import { newOrderedId } from "../../infrastructure/persistence/requests/request-rows";
import {
  CANDIDATE_KINDS, DISPATCH_ROUTES, ENTITY_AGENT, isConversationRoute, profileOf, type ConversationRoute, type DispatchRoute,
  type ProfileStepAgent,
} from "./request-steps";
import { formatNow } from "../agent/time";
import { namesScheduledTask, type SchedulingActions, type SchedulingReply } from "../scheduled-tasks/schedule-from-chat";

export interface RequestDispatcherOptions {
  /** A lista curta das entidades que o agente de escrita pode alterar. Sem ela, ele so cria ou busca por consulta. */
  candidates?: CandidateQuery;
  /**
   * O modelo padrao que responde um pedido de configuracao deste usuario; nada quando o modo modelo nao vale para
   * ele. O pedido que ja traz a escolha do usuario usa a dele no lugar do padrao.
   */
  model?: (userId: string) => Promise<ModelSelection | undefined>;
  /**
   * O que a rota por passos faz sozinha com a propria conversa: pô-la num projeto e mandá-la para revisão. Sem isto, o
   * JEV nem recebe as duas perguntas e o pedido segue o caminho de sempre (o Hermes, pelas ferramentas).
   */
  conversation?: ConversationActions;
  /** Quem cria a tarefa agendada pedida em texto. Sem isto, o JEV nem recebe a pergunta. */
  schedule?: SchedulingActions;
  /**
   * Os pedidos `query` e `write` vao ao agente de perfil `entidades` (pi, ADR 0038), com a lista curta, em vez dos
   * agentes de consulta e de escrita dos passos. Ligado so com `AGENT_RUNTIME=pi`; sem isto nada muda.
   */
  entityProfile?: boolean;
  /**
   * Tudo o que iria ao Hermes (nenhum `yes`, `yes` incerto, mais de um `yes`, JEV fora do ar e `fallback:`) vai ao perfil
   * `geral` (pi, ADR 0038), como um passo do turno. Ligado so com `AGENT_RUNTIME=pi`; sem isto nada muda.
   */
  generalProfile?: boolean;
  /**
   * A pergunta `meal` entra no JEV e vai ao perfil `refeicoes` (pi, ADR 0038): registrar o que comeu ou perguntar calorias
   * ou receita. Ligado junto com `entityProfile`; sem isto o JEV nem recebe a pergunta.
   */
  mealProfile?: boolean;
}

/**
 * O JEV de entrada: uma chamada com tres perguntas de sim ou nao, e so elas. Um unico `yes` certo escolhe o destino:
 *
 * - `query`: o pedido so consulta o banco. Um passo do agente de consulta.
 * - `write`: o pedido so cria ou atualiza entidades. Um passo do agente de escrita, que recebe a lista curta do que
 *   ja existe e decide sozinho o que criar, o que alterar e o que ligar.
 * - `config`: o pedido trata da configuracao do app, do modelo ou do provedor. Passa para a rota do modo modelo.
 * - `schedule`: o pedido e para a IA fazer algo sozinha num horario (ADR 0036). A API cria a tarefa agendada, ou
 *   pergunta o que falta, e responde em texto, sem passo; a mensagem seguinte a uma pergunta vai direto a ela, sem o
 *   JEV. Ao atender uma execucao agendada a pergunta nao e feita: uma rotina nao cria rotinas.
 * - `conversation_project` e `conversation_review`, so numa conversa (`chat`): o pedido e para pôr a propria conversa num
 *   projeto ou mandá-la para revisao. A API faz isso aqui mesmo e responde em texto, sem passo, sem Hermes e sem
 *   modelo (ADR 0026).
 *
 * O pedido que cita "cron" ou "tarefa agendada" vai ao agente de agendamento antes do JEV; se o agente disser que nao
 * e para criar, segue o caminho daqui.
 *
 * Sem nenhum `yes`, o pedido e uma tarefa de agente e passa para a rota do Hermes. Um `yes` incerto, mais de um
 * `yes`, JEV fora do ar ou modo modelo indisponivel tambem vao ao Hermes, como fallback (ADR 0018). Um pedido
 * escrito como `fallback: <pedido>` vai direto ao Hermes, sem a chamada ao JEV.
 */
export class RequestDispatcher {
  private readonly logger = new Logger(RequestDispatcher.name);

  constructor(
    private readonly store: RequestStore,
    private readonly jev: JevClient,
    private readonly options: RequestDispatcherOptions = {},
  ) {}

  async run(requestId: string, signal?: AbortSignal): Promise<void> {
    const request = await this.store.find(requestId);
    // So o pedido que ainda nao tem destino: uma nova tentativa depois da entrega nao despacha de novo.
    if (request?.status !== "preparing") return;
    // Numa conversa, a hora e a da mensagem do turno, nao a da conversa.
    const asked = askedAt(request);

    // A execucao agendada que aponta para um perfil (ADR 0038) vai direto a ele: nenhuma pergunta ao JEV, nem a do
    // agendamento, e o `fallback:` da instrucao nao a desvia.
    if (request.profile) {
      await this.beginScheduledProfile(request, request.profile);
      return;
    }

    // `fallback: <pedido>`: quem pediu ja escolheu o caminho; o JEV nem e consultado.
    if (request.forceFallback) {
      this.logger.log(`request=${requestId} fallback pedido pelo prefixo; JEV de entrada pulado, direto ao Hermes`);
      await this.handToHermes(request, { answers: {}, uncertain: [], fallbackReason: "forced" });
      return;
    }

    // Uma tentativa anterior do job ja criou a tarefa agendada deste turno e caiu antes de responder: so falta fechar,
    // seja qual for o destino que o roteador escolheria agora.
    const created = await this.options.schedule?.created(request);
    if (created) {
      await this.answerSchedule(request, { answers: {}, uncertain: [], route: "schedule" }, created);
      return;
    }

    // A resposta a uma pergunta do agendamento ("as 7h") o roteador nao reconheceria sozinha, e quem cita a cron ja
    // disse o que quer. Se nao era para criar nada, o agente diz e o pedido segue o caminho de sempre.
    if (this.options.schedule && !isScheduledRunKind(request.kind)
      && (namesScheduledTask(request.prompt) || await this.awaitsScheduleReply(request))) {
      const reply = await this.options.schedule.reply(request, signal);
      if (reply) {
        await this.answerSchedule(request, { answers: {}, uncertain: [], route: "schedule" }, reply);
        return;
      }
    }

    const routes = this.routesOf(request);
    const questions = Object.fromEntries(routes.map((name) => [name, dispatchConfig.questions[name]])) as Record<string, ChoiceQuestion>;
    let result: JevResult;
    try {
      result = await this.jev.ask(dispatchConfig, {
        message: request.prompt,
        screen: request.context ?? null,
        now: asked.toISOString(),
        nowLocal: formatNow(asked),
      }, questions, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      const reason = error instanceof JevUnavailableError ? `jev_${error.reason}` : "jev_error";
      this.logger.warn(`request=${requestId} JEV de entrada falhou (${reason}); indo ao Hermes`);
      await this.handToHermes(request, { answers: {}, uncertain: [], fallbackReason: reason });
      return;
    }

    const record: DispatchRecord = { model: result.model, latencyMs: result.latencyMs, answers: {}, uncertain: [] };
    for (const name of routes) {
      const answer = result.answers[name];
      if (answer) record.answers[name] = { choice: answer.choice, confidence: answer.confidence, probability: answer.probability };
    }

    const route = this.routeOf(result, record, routes);
    if (!route) {
      await this.toHermes(request, record, record.uncertain.length > 0 ? "uncertain" : undefined);
      return;
    }
    record.route = route;
    if (isConversationRoute(route)) {
      await this.actOnConversation(request, record, route);
      return;
    }
    switch (route) {
      case "schedule": {
        const reply = await this.options.schedule?.reply(request, signal);
        if (!reply) {
          delete record.route;
          await this.toHermes(request, record, "not_schedule");
          return;
        }
        await this.answerSchedule(request, record, reply);
        return;
      }
      case "query":
        if (this.options.entityProfile) {
          await this.beginProfile(request, record, "entidades");
          return;
        }
        await this.begin(request, record, { id: newOrderedId(), agent: "query", expected: "one" });
        return;
      case "write": {
        if (this.options.entityProfile) {
          await this.beginProfile(request, record, "entidades");
          return;
        }
        const step: NewStep = { id: newOrderedId(), agent: ENTITY_AGENT, expected: "many" };
        await this.attachCandidates(request, step, record);
        await this.begin(request, record, step);
        return;
      }
      case "meal":
        await this.beginProfile(request, record, "refeicoes");
        return;
      case "config": {
        const standard = await this.options.model?.(request.userId);
        const model = standard && (request.model ?? standard);
        if (!model) {
          await this.toHermes(request, record, "model_unavailable");
          return;
        }
        this.logDispatch(requestId, record, `modo modelo: ${model.provider} ${model.model}`);
        await this.store.handToModel(request, record, model);
        return;
      }
    }
  }

  /**
   * As perguntas que este pedido faz ao JEV: as do despacho, a do agendamento (menos ao atender uma execucao agendada)
   * e, so numa conversa (`chat`) com as acoes da conversa ligadas, as duas que agem sobre ela. Um pedido que nao e
   * conversa nao tem o que pôr num projeto nem o que revisar.
   */
  private routesOf(request: RequestRecord): readonly DispatchRoute[] {
    const onConversation = this.options.conversation !== undefined && isChatKind(request.kind);
    const schedules = this.options.schedule !== undefined && !isScheduledRunKind(request.kind);
    return DISPATCH_ROUTES.filter((name) => {
      if (name === "schedule") return schedules;
      if (name === "meal") return this.options.mealProfile === true;
      return onConversation || !isConversationRoute(name);
    });
  }

  /** O turno anterior desta conversa terminou com uma pergunta do agendamento. */
  private async awaitsScheduleReply(request: RequestRecord): Promise<boolean> {
    return isChatKind(request.kind) && this.store.previousTurnAwaitsReply(request);
  }

  /** A resposta do agendamento encerra o turno em texto, como as acoes da conversa: sem passo, Hermes ou modelo. */
  private async answerSchedule(request: RequestRecord, record: DispatchRecord, reply: SchedulingReply): Promise<void> {
    this.logDispatch(request.id, record, reply.awaitsReply ? "agendamento: pergunta" : "agendamento");
    await this.store.answer(request, { ...record, ...(reply.awaitsReply ? { awaitsReply: true } : {}) }, reply.message);
  }

  /**
   * O pedido e sobre a propria conversa: a API faz o que ele pede, chamando os casos de uso das ferramentas, e o turno
   * termina com a resposta em texto. Vem antes de gravar o despacho: se a acao falha, o job tenta de novo com o pedido
   * ainda `preparing` (as duas sao idempotentes). O despacho entra sem passo nenhum e o turno fecha na mesma gravacao;
   * o fim do turno le "Pular revisao" ja desligada e deixa `to_review`.
   */
  private async actOnConversation(request: RequestRecord, record: DispatchRecord, route: ConversationRoute): Promise<void> {
    const actions = this.options.conversation;
    if (!actions) return;
    const message = route === "conversation_project"
      ? await actions.setProject(request.id, request.userId, request.prompt)
      : await actions.sendToReview(request.id, request.userId);
    this.logDispatch(request.id, record, `conversa: ${route}`);
    await this.store.answer(request, record, message);
  }

  /**
   * O destino e a unica pergunta respondida `yes`, quando a resposta passa da certeza minima. Mais de um `yes`, ou
   * um `yes` incerto, deixa o destino em duvida (as perguntas ficam em `uncertain`); nenhum `yes` e o Hermes.
   */
  private routeOf(result: JevResult, record: DispatchRecord, routes: readonly DispatchRoute[]): DispatchRoute | undefined {
    const yes = routes.filter((name) => result.answers[name]?.choice === "yes");
    // `meal` e a mais especifica: "comi 200g de macarrao" tambem e `write`, e "quantas calorias comi hoje?" tambem e
    // `query`. Certa, ela vence essas duas (o perfil `refeicoes` tem as ferramentas das duas); qualquer outro `yes`
    // junto com ela deixa o destino em duvida.
    if (yes.includes("meal") && isAccepted(result.answers.meal, dispatchConfig.minCertainty)) {
      if (yes.every((name) => name === "meal" || name === "query" || name === "write")) return "meal";
      record.uncertain.push(...yes);
      return undefined;
    }
    const [only] = yes;
    if (!only) return undefined;
    if (yes.length === 1 && isAccepted(result.answers[only], dispatchConfig.minCertainty)) return only;
    record.uncertain.push(...yes);
    return undefined;
  }

  /**
   * O agente de escrita recebe a lista curta do que o pedido pode estar alterando: tarefas, artefatos e series. Quem
   * escolhe dentro dela e ele. Falha aqui nao derruba o passo: sem a lista, ele ainda pode buscar por uma consulta.
   */
  private async attachCandidates(request: RequestRecord, step: NewStep, record: DispatchRecord): Promise<void> {
    if (!this.options.candidates) return;
    try {
      const shortlist = await this.options.candidates.shortlist({
        userId: request.userId, now: askedAt(request), kinds: CANDIDATE_KINDS,
      });
      record.candidates = { shortlisted: shortlist.length, selected: shortlist.length };
      if (shortlist.length > 0) step.input = { candidates: shortlist };
    } catch (error) {
      this.logger.warn(`request=${request.id} lista de candidatos falhou: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Um passo de um perfil pi: consulta e escrita sao o mesmo agente, com a lista curta do que ja existe. */
  private async beginProfile(request: RequestRecord, record: DispatchRecord, profile: ProfileStepAgent): Promise<void> {
    const step: NewStep = { id: newOrderedId(), agent: profile, expected: "many" };
    await this.attachCandidates(request, step, record);
    await this.begin(request, record, step);
  }

  /**
   * O perfil escolhido na tarefa agendada executa o pedido, sem o JEV. Um perfil que este ambiente nao roda (os agentes pi
   * desligados, ou um perfil que ainda nao e passo) falha a execucao com o aviso de indisponivel: ele nunca cai no
   * despacho de sempre, que nao e o que a pessoa pediu.
   */
  private async beginScheduledProfile(request: RequestRecord, name: AgentProfileName): Promise<void> {
    const agent = profileOf(name);
    if (!agent || !this.options.entityProfile) throw new LlmUnavailableError(`O agente ${name} não está ligado neste ambiente.`);
    await this.beginProfile(request, { answers: {}, uncertain: [] }, agent);
  }

  private async begin(request: RequestRecord, record: DispatchRecord, step: NewStep): Promise<void> {
    this.logDispatch(request.id, record, `passo: ${step.agent}`);
    await this.store.beginSteps(request, [step], record);
  }

  /** O pedido passa para a rota do Hermes: como tarefa de agente ou, com `reason`, como fallback. */
  private async toHermes(request: RequestRecord, record: DispatchRecord, reason?: string): Promise<void> {
    if (reason) record.fallbackReason = reason;
    this.logDispatch(request.id, record, reason ? `hermes (fallback: ${reason})` : "hermes: tarefa de agente");
    await this.handToHermes(request, record);
  }

  /** O destino de tudo o que iria ao Hermes: o perfil `geral`, como um passo, ou, sem ele, a rota do Hermes. */
  private async handToHermes(request: RequestRecord, record: DispatchRecord): Promise<void> {
    if (!this.options.generalProfile) {
      await this.store.handToHermes(request, record);
      return;
    }
    const step: NewStep = { id: newOrderedId(), agent: "geral", expected: "many" };
    await this.attachCandidates(request, step, record);
    await this.begin(request, record, step);
  }

  /**
   * Um bloco por despacho: uma linha por pergunta com a resposta do JEV e o que o servidor fez com ela. So
   * escolhas, confiancas e nomes: o texto do pedido nao vai para o log.
   */
  private logDispatch(requestId: string, record: DispatchRecord, outcome: string): void {
    // As perguntas do agendamento e da conversa so aparecem quando foram feitas.
    const asked = DISPATCH_ROUTES.filter((name) => (name !== "schedule" && name !== "meal" && !isConversationRoute(name)) || record.answers[name]);
    const width = Math.max(...asked.map((name) => name.length));
    const rows = asked.map((name) => {
      const answer = record.answers[name];
      const verdict = record.uncertain.includes(name) ? "incerta" : name === record.route ? "destino" : "";
      const given = answer
        ? `${answer.choice.padEnd(3)} conf ${answer.confidence.toFixed(2)}  prob ${answer.probability.toFixed(2)}`
        : "sem resposta";
      return `    ${name.padEnd(width)}  ${given.padEnd(28)}  ${verdict}`.trimEnd();
    });
    const lines = [
      `request=${requestId}  JEV de entrada  modelo=${record.model ?? "?"}  ${record.latencyMs ?? "?"}ms  minCertainty=${dispatchConfig.minCertainty}`,
      ...rows,
      `  => ${outcome}`,
    ];
    if (record.candidates) lines.push(`  => candidatos para o agente de escrita: ${record.candidates.shortlisted}`);
    this.logger.log(lines.join("\n"));
  }
}
