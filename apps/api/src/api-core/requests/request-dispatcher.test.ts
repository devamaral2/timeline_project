import type { AgentRequestKind, ModelSelection } from "@repo/contracts";
import { describe, expect, test, vi } from "vitest";
import { SetConversationProjectUseCase } from "../../features/set-conversation-project/set-conversation-project.usecase";
import { SetConversationSkipReviewUseCase } from "../../features/set-conversation-skip-review/set-conversation-skip-review.usecase";
import { InMemoryProjectQuery } from "../projects/testing/in-memory-project.query";
import { ConversationActionsFromUseCases, type ConversationActions } from "./conversation-actions";
import { JevUnavailableError } from "./jev.client";
import type { SchedulingActions, SchedulingReply } from "../scheduled-tasks/schedule-from-chat";
import type { EditCandidate } from "./request-candidates";
import { dispatchConfig } from "./request-config";
import { RequestDispatcher, type RequestDispatcherOptions } from "./request-dispatcher";
import { parseFallbackCommand } from "./request-steps";
import { InMemoryRequestStore } from "./testing/in-memory-request-store";
import { confident, dispatchAnswers, scriptedJev } from "./testing/request-test-kit";

const MODEL: ModelSelection = { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" };

function setup(respond: Parameters<typeof scriptedJev>[0], options: RequestDispatcherOptions = {}) {
  const store = new InMemoryRequestStore();
  store.seed({ id: "r1", prompt: "pedido", status: "preparing" });
  const jev = scriptedJev(respond);
  return { store, jev, dispatcher: new RequestDispatcher(store, jev.client, options) };
}

describe("comando fallback:", () => {
  test("o prefixo sai e fica so o pedido, com qualquer caixa e espaco", () => {
    expect(parseFallbackCommand("fallback: qual a capital da França?")).toBe("qual a capital da França?");
    expect(parseFallbackCommand("  Fallback :almoço ao meio-dia\ne um texto ")).toBe("almoço ao meio-dia\ne um texto");
    expect(parseFallbackCommand("FALLBACK:x")).toBe("x");
  });

  test("sem pedido, ou fora do comeco da mensagem, nao e comando", () => {
    expect(parseFallbackCommand("fallback:")).toBeNull();
    expect(parseFallbackCommand("fallback:   ")).toBeNull();
    expect(parseFallbackCommand("fallback sem dois pontos")).toBeNull();
    expect(parseFallbackCommand("use o fallback: crie um texto")).toBeNull();
  });
});

describe("despacho pelo JEV de entrada", () => {
  test("uma chamada so, com as tres perguntas de sim ou nao e nada mais", async () => {
    const { dispatcher, jev } = setup(() => dispatchAnswers("write"));
    await dispatcher.run("r1");
    expect(jev.ask).toHaveBeenCalledTimes(1);
    const asked = jev.ask.mock.calls[0]?.[2] as Record<string, { criteria: Record<string, string> }>;
    expect(Object.keys(asked)).toEqual(["query", "write", "config"]);
    for (const question of Object.values(asked)) expect(Object.keys(question.criteria)).toEqual(["yes", "no"]);
  });

  test("so consultar vai ao agente de consulta ao banco", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers("query"));
    await dispatcher.run("r1");
    expect(store.stepRecords.map((step) => step.agent)).toEqual(["query"]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["request-step"]);
    expect(store.require("r1")).toMatchObject({
      route: "steps", status: "running", dispatch: { model: "jev-test", route: "query", uncertain: [] },
    });
  });

  test("so criar ou atualizar vai ao agente unico de escrita, num passo so", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers("write"));
    await dispatcher.run("r1");
    expect(store.stepRecords.map((step) => step.agent)).toEqual(["entity"]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["request-step"]);
    expect(store.require("r1")).toMatchObject({ route: "steps", status: "running", dispatch: { route: "write" } });
    expect(store.require("r1").dispatch?.fallbackReason).toBeUndefined();
  });

  test.each(["query", "write"] as const)("com o perfil entidades ligado, o pedido %s vai a ele, num passo so", async (route) => {
    const { store, dispatcher } = setup(() => dispatchAnswers(route), { entityProfile: true });
    await dispatcher.run("r1");
    expect(store.stepRecords.map((step) => step.agent)).toEqual(["entidades"]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["request-step"]);
    expect(store.require("r1")).toMatchObject({ route: "steps", status: "running", dispatch: { route } });
  });

  test("a execucao agendada com perfil vai direto a ele, sem o JEV, e o fallback: da instrucao nao a desvia", async () => {
    const { store, jev, dispatcher } = setup(() => dispatchAnswers("config"), { entityProfile: true });
    store.seed({ id: "r2", prompt: "rotina", status: "preparing", kind: "cron_run", profile: "entidades", forceFallback: true });
    await dispatcher.run("r2");
    expect(jev.ask).not.toHaveBeenCalled();
    expect(store.stepRecords.map((step) => step.agent)).toEqual(["entidades"]);
    expect(store.require("r2")).toMatchObject({ route: "steps", status: "running" });
  });

  test("o perfil da execucao agendada que este ambiente nao roda falha a execucao: nunca cai no despacho de sempre", async () => {
    const { store, jev, dispatcher } = setup(() => dispatchAnswers("write"));
    store.seed({ id: "r2", prompt: "rotina", status: "preparing", kind: "cron_run", profile: "entidades" });
    await expect(dispatcher.run("r2")).rejects.toThrow("não está ligado");
    store.seed({ id: "r3", prompt: "rotina", status: "preparing", kind: "cron_run", profile: "perfil-sem-arquivo" as never });
    const piOn = new RequestDispatcher(store, jev.client, { entityProfile: true });
    await expect(piOn.run("r3")).rejects.toThrow("não está ligado");
    expect(jev.ask).not.toHaveBeenCalled();
    expect(store.stepRecords).toEqual([]);
  });

  describe("pergunta meal (ADR 0038)", () => {
    const profiles = { entityProfile: true, mealProfile: true } as const;

    test("so e perguntada com o perfil refeicoes ligado: sem ele o JEV continua com as tres perguntas", async () => {
      const off = setup(() => dispatchAnswers("write"), { entityProfile: true });
      await off.dispatcher.run("r1");
      expect(Object.keys(off.jev.ask.mock.calls[0]?.[2] as object)).toEqual(["query", "write", "config"]);

      const on = setup(() => dispatchAnswers("meal"), profiles);
      await on.dispatcher.run("r1");
      expect(Object.keys(on.jev.ask.mock.calls[0]?.[2] as object)).toEqual(["query", "write", "config", "meal"]);
    });

    test("um meal certo vai ao perfil refeicoes, num passo so", async () => {
      const { store, dispatcher } = setup(() => dispatchAnswers("meal"), profiles);
      await dispatcher.run("r1");
      expect(store.stepRecords.map((step) => step.agent)).toEqual(["refeicoes"]);
      expect(store.require("r1")).toMatchObject({ route: "steps", status: "running", dispatch: { route: "meal", uncertain: [] } });
    });

    test.each(["query", "write"] as const)("meal e %s juntos (\"comi 200g de macarrao\") vao ao refeicoes, sem cair no Hermes", async (other) => {
      const { store, dispatcher } = setup(() => dispatchAnswers("meal", { [other]: confident("yes") }), profiles);
      await dispatcher.run("r1");
      expect(store.stepRecords.map((step) => step.agent)).toEqual(["refeicoes"]);
      expect(store.require("r1").dispatch).toMatchObject({ route: "meal", uncertain: [] });
    });

    test("meal com um yes de outro destino (config) continua em duvida e vai ao Hermes", async () => {
      const { store, dispatcher } = setup(() => dispatchAnswers("meal", { config: confident("yes") }), { ...profiles, model: async () => MODEL });
      await dispatcher.run("r1");
      expect(store.stepRecords).toEqual([]);
      expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { uncertain: ["config", "meal"], fallbackReason: "uncertain" } });
    });

    test("meal incerto (abaixo do limiar) nao vai ao refeicoes; vai ao Hermes", async () => {
      const { store, dispatcher } = setup(() => dispatchAnswers(undefined, { meal: confident("yes", 0.6) }), profiles);
      await dispatcher.run("r1");
      expect(store.stepRecords).toEqual([]);
      expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { uncertain: ["meal"] } });
    });

    test("meal incerto com write certo: o limiar do meal vale e o pedido nao e tratado como write", async () => {
      const { store, dispatcher } = setup(() => dispatchAnswers("write", { meal: confident("yes", 0.6) }), profiles);
      await dispatcher.run("r1");
      expect(store.stepRecords).toEqual([]);
      expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { uncertain: ["write", "meal"] } });
    });
  });

  test("configuracao do app vai ao modo modelo: o pedido muda de rota e guarda o modelo que responde", async () => {
    const asked: string[] = [];
    const { store, dispatcher } = setup(() => dispatchAnswers("config"), {
      model: async (userId) => {
        asked.push(userId);
        return MODEL;
      },
    });
    await dispatcher.run("r1");
    expect(asked).toEqual([store.require("r1").userId]);
    expect(store.stepRecords).toEqual([]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["model-turn"]);
    expect(store.require("r1")).toMatchObject({ route: "model", status: "queued", model: MODEL, dispatch: { route: "config" } });
  });

  test("configuracao num pedido que ja traz a escolha do usuario responde com o modelo dele, nao com o padrao", async () => {
    const chosen: ModelSelection = { provider: "openai", model: "gpt-6.2-sol", effort: "high" };
    const { store, dispatcher } = setup(() => dispatchAnswers("config"), { model: async () => MODEL });
    store.require("r1").model = chosen;
    await dispatcher.run("r1");
    expect(store.require("r1")).toMatchObject({ route: "model", model: chosen });
  });

  test("a escolha do usuario nao abre o modo modelo para quem ele nao vale", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers("config"), { model: async () => undefined });
    store.require("r1").model = MODEL;
    await dispatcher.run("r1");
    expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { fallbackReason: "model_unavailable" } });
  });

  test.each([
    ["sem o modo modelo neste ambiente", {}],
    ["o modo modelo nao vale para este usuario", { model: async () => undefined }],
  ])("configuracao com %s vai ao Hermes", async (_, options: RequestDispatcherOptions) => {
    const { store, dispatcher } = setup(() => dispatchAnswers("config"), options);
    await dispatcher.run("r1");
    expect(store.jobs.map((job) => job.kind)).toEqual(["hermes-turn"]);
    expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { route: "config", fallbackReason: "model_unavailable" } });
  });

  test("tres respostas nao: e uma tarefa de agente e vai ao Hermes, sem passo e sem motivo de fallback", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers());
    await dispatcher.run("r1");
    expect(store.stepRecords).toEqual([]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["hermes-turn"]);
    expect(store.require("r1")).toMatchObject({ route: "hermes", status: "queued", dispatch: { uncertain: [] } });
    expect(store.require("r1").dispatch?.route).toBeUndefined();
    expect(store.require("r1").dispatch?.fallbackReason).toBeUndefined();
  });

  test("um sim incerto nao escolhe destino: o pedido vai ao Hermes", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers(undefined, { write: confident("yes", dispatchConfig.minCertainty) }));
    await dispatcher.run("r1");
    expect(store.stepRecords).toEqual([]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["hermes-turn"]);
    expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { fallbackReason: "uncertain", uncertain: ["write"] } });
  });

  test("mais de um sim nao escolhe destino, mesmo com os dois certos: o pedido mistura coisas e vai ao Hermes", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers("write", { query: confident("yes") }));
    await dispatcher.run("r1");
    expect(store.stepRecords).toEqual([]);
    expect(store.require("r1")).toMatchObject({ route: "hermes", dispatch: { fallbackReason: "uncertain", uncertain: ["query", "write"] } });
  });

  test("um nao incerto nas outras perguntas nao atrapalha o sim certo", async () => {
    const { store, dispatcher } = setup(() => dispatchAnswers("write", { query: confident("no", 0.4) }));
    await dispatcher.run("r1");
    expect(store.stepRecords.map((step) => step.agent)).toEqual(["entity"]);
  });

  test.each([
    ["sem chave", new JevUnavailableError("no_api_key"), "jev_no_api_key"],
    ["provedor fora", new JevUnavailableError("provider"), "jev_provider"],
  ])("JEV indisponivel (%s) vai ao Hermes", async (_, error, reason) => {
    const { store, dispatcher } = setup(() => error);
    await dispatcher.run("r1");
    expect(store.jobs.map((job) => job.kind)).toEqual(["hermes-turn"]);
    expect(store.require("r1").dispatch).toMatchObject({ fallbackReason: reason });
  });

  test("pedido com o prefixo fallback: vai direto ao Hermes, sem consultar o JEV", async () => {
    // O JEV reconheceria uma criacao; com o prefixo ele nem e chamado.
    const { store, dispatcher, jev } = setup(() => dispatchAnswers("write"));

    store.require("r1").forceFallback = true;
    await dispatcher.run("r1");

    expect(jev.ask).not.toHaveBeenCalled();
    expect(store.stepRecords).toEqual([]);
    expect(store.jobs.map((job) => job.kind)).toEqual(["hermes-turn"]);
    expect(store.require("r1")).toMatchObject({ route: "hermes", status: "queued" });
    expect(store.require("r1").dispatch).toEqual({ answers: {}, uncertain: [], fallbackReason: "forced" });
  });

  test("so despacha pedidos que ainda esperam despacho", async () => {
    const { store, dispatcher, jev } = setup(() => dispatchAnswers("write"));
    store.require("r1").status = "running";
    await dispatcher.run("r1");
    expect(jev.ask).not.toHaveBeenCalled();
    expect(store.stepRecords).toHaveLength(0);
  });
});

describe("candidatos do agente de escrita", () => {
  const shortlist: EditCandidate[] = [
    { kind: "task", id: "e1", name: "Reunião", taskKind: "common" },
    { kind: "artifact", id: "a1", name: "Lista de compras", artifactType: "text" },
    { kind: "recurrence", id: "s1", name: "Corrida", cadence: "toda segunda às 07:00" },
  ];

  test("o servidor lista tarefas, artefatos e series e entrega a lista inteira ao agente: o JEV nao escolhe nada", async () => {
    const kinds: string[][] = [];
    const { store, dispatcher, jev } = setup(() => dispatchAnswers("write"), {
      candidates: {
        shortlist: async (input) => {
          kinds.push([...input.kinds]);
          return shortlist;
        },
      },
    });

    await dispatcher.run("r1");

    expect(kinds).toEqual([["task", "artifact", "recurrence"]]);
    // A unica chamada ao JEV e a do destino.
    expect(jev.ask).toHaveBeenCalledTimes(1);
    expect(store.stepRecords[0]?.input?.candidates).toEqual(shortlist);
    expect(store.require("r1").dispatch).toMatchObject({ candidates: { shortlisted: 3, selected: 3 } });
  });

  test("consulta e configuracao nunca listam candidatos", async () => {
    const candidates = { shortlist: async () => { throw new Error("nao devia listar"); } };
    for (const route of ["query", "config"] as const) {
      const { store, dispatcher } = setup(() => dispatchAnswers(route), { candidates, model: async () => MODEL });
      await dispatcher.run("r1");
      expect(store.require("r1").dispatch?.candidates).toBeUndefined();
    }
  });

  test("lista vazia ou lista que falhou: o passo nasce sem candidatos e o agente ainda pode consultar", async () => {
    const empty = setup(() => dispatchAnswers("write"), { candidates: { shortlist: async () => [] } });
    await empty.dispatcher.run("r1");
    expect(empty.store.stepRecords).toMatchObject([{ agent: "entity" }]);
    expect(empty.store.stepRecords[0]?.input).toBeUndefined();

    const broken = setup(() => dispatchAnswers("write"), { candidates: { shortlist: async () => { throw new Error("banco fora"); } } });
    await broken.dispatcher.run("r1");
    expect(broken.store.stepRecords).toMatchObject([{ agent: "entity" }]);
    expect(broken.store.stepRecords[0]?.input).toBeUndefined();
  });
});

describe("a conversa age sobre si mesma, sem Hermes e sem passo", () => {
  const actions = (over: Partial<ConversationActions> = {}): ConversationActions & { calls: unknown[][] } => {
    const calls: unknown[][] = [];
    return {
      calls,
      setProject: async (...args) => { calls.push(["project", ...args]); return over.setProject ? over.setProject(...args) : "A conversa está no projeto Casa."; },
      sendToReview: async (...args) => { calls.push(["review", ...args]); return over.sendToReview ? over.sendToReview(...args) : "A conversa está para revisão."; },
    };
  };
  const chat = (respond: Parameters<typeof scriptedJev>[0], conversation?: ConversationActions) => {
    const store = new InMemoryRequestStore();
    store.seed({ id: "c1", kind: "chat", prompt: "põe esta conversa no projeto Casa", status: "preparing", turnId: "t1" });
    const jev = scriptedJev(respond);
    return { store, jev, dispatcher: new RequestDispatcher(store, jev.client, conversation ? { conversation } : {}) };
  };

  test("numa conversa com as acoes ligadas, o JEV recebe as cinco perguntas", async () => {
    const { dispatcher, jev } = chat(() => dispatchAnswers(), actions());
    await dispatcher.run("c1");
    expect(Object.keys(jev.ask.mock.calls[0]?.[2] as object)).toEqual(["query", "write", "config", "conversation_project", "conversation_review"]);
  });

  test("sem as acoes, ou fora de uma conversa, o JEV recebe so as tres de sempre e ignora um sim da conversa", async () => {
    const without = chat(() => dispatchAnswers("conversation_project"));
    await without.dispatcher.run("c1");
    expect(Object.keys(without.jev.ask.mock.calls[0]?.[2] as object)).toEqual(["query", "write", "config"]);
    expect(without.store.require("c1")).toMatchObject({ route: "hermes", status: "queued", dispatch: { uncertain: [] } });
    expect(Object.keys(without.store.require("c1").dispatch?.answers ?? {})).toEqual(["query", "write", "config"]);

    const outside = setup(() => dispatchAnswers("conversation_review"), { conversation: actions() });
    await outside.dispatcher.run("r1");
    expect(Object.keys(outside.jev.ask.mock.calls[0]?.[2] as object)).toEqual(["query", "write", "config"]);
    expect(outside.store.require("r1")).toMatchObject({ route: "hermes", status: "queued" });
  });

  test("pôr a conversa num projeto: a acao recebe a conversa, a pessoa e a mensagem, e o turno termina com a frase dela", async () => {
    const conversation = actions();
    const { store, dispatcher } = chat(() => dispatchAnswers("conversation_project"), conversation);
    await dispatcher.run("c1");

    expect(conversation.calls).toEqual([["project", "c1", "user-1", "põe esta conversa no projeto Casa"]]);
    expect(store.stepRecords).toEqual([]);
    expect(store.jobs).toEqual([]);
    expect(store.require("c1")).toMatchObject({
      status: "completed", answer: "A conversa está no projeto Casa.", dispatch: { route: "conversation_project", uncertain: [] },
    });
  });

  test("mandar a conversa para revisao: o turno termina para revisar, mesmo com Pular revisao ligada, porque a opcao ja foi desligada", async () => {
    const store = new InMemoryRequestStore();
    store.seed({ id: "c1", kind: "chat", prompt: "manda esta conversa para revisão", status: "preparing", skipReview: true });
    const projects = new InMemoryProjectQuery();
    const conversation = new ConversationActionsFromUseCases(
      new SetConversationProjectUseCase(store, projects), new SetConversationSkipReviewUseCase(store), projects,
    );
    const dispatcher = new RequestDispatcher(store, scriptedJev(() => dispatchAnswers("conversation_review")).client, { conversation });
    await dispatcher.run("c1");

    expect(store.require("c1")).toMatchObject({
      status: "completed", skipReview: false, situation: "to_review", dispatch: { route: "conversation_review" },
      answer: "A conversa está para revisão: Revisada e Guardada ficaram desligadas.",
    });
  });

  test("um sim incerto da conversa nao age: o pedido vai ao Hermes", async () => {
    const conversation = actions();
    const { store, dispatcher } = chat(() => dispatchAnswers(undefined, { conversation_project: confident("yes", dispatchConfig.minCertainty) }), conversation);
    await dispatcher.run("c1");
    expect(conversation.calls).toEqual([]);
    expect(store.require("c1")).toMatchObject({ route: "hermes", dispatch: { fallbackReason: "uncertain", uncertain: ["conversation_project"] } });
  });

  test("a acao que falha deixa o pedido preparing, para o job tentar de novo", async () => {
    const conversation = actions({ setProject: async () => { throw new Error("banco fora"); } });
    const { store, dispatcher } = chat(() => dispatchAnswers("conversation_project"), conversation);
    await expect(dispatcher.run("c1")).rejects.toThrow("banco fora");
    expect(store.require("c1")).toMatchObject({ status: "preparing" });
    expect(store.require("c1").dispatch).toBeUndefined();
  });
});

describe("pedido que cita cron ou tarefa agendada", () => {
  const USER_ASKED = "crie uma tarefa de cron para mim que roda toda meia noite e 30 min que cria um compromisso de corrida para 6 horas do proximo dia";

  function withSchedule(prompt: string, answer: SchedulingReply | undefined, kind: AgentRequestKind = "chat") {
    const reply = vi.fn<SchedulingActions["reply"]>(async () => answer);
    const built = setup(() => dispatchAnswers("write"), { schedule: { created: async () => undefined, reply } });
    built.store.seed({ id: "r1", prompt, kind, status: "preparing" });
    return { ...built, reply };
  }

  test.each([
    USER_ASKED,
    "cria uma cron que todo dia 7h resume meus e-mails",
    "Cron: toda sexta 18h faz um balanço da semana",
    "quero um cronjob que roda de hora em hora",
    "faz um cron job pra conferir o preço amanhã 10h",
    "nova tarefa agendada: todo dia 8h me traga as notícias",
  ])("vai direto ao agendamento, sem o JEV: %s", async (prompt) => {
    const { store, jev, dispatcher, reply } = withSchedule(prompt, { message: "Criei.", awaitsReply: false });
    await dispatcher.run("r1");
    expect(reply).toHaveBeenCalledTimes(1);
    expect(jev.ask).not.toHaveBeenCalled();
    expect(store.require("r1")).toMatchObject({ status: "completed", answer: "Criei.", dispatch: { route: "schedule" } });
  });

  test("a resposta a uma pergunta do agendamento volta ao agente sem ler a conversa inteira", async () => {
    const { store, jev, dispatcher, reply } = withSchedule("às 7h", { message: "Criei.", awaitsReply: false });
    vi.spyOn(store, "previousTurnAwaitsReply").mockResolvedValue(true);
    const turns = vi.spyOn(store, "turns");

    await dispatcher.run("r1");

    expect(reply).toHaveBeenCalledTimes(1);
    expect(jev.ask).not.toHaveBeenCalled();
    expect(turns).not.toHaveBeenCalled();
  });

  test("se o agente diz que nao e para criar, o pedido segue pelo JEV", async () => {
    const { store, jev, dispatcher } = withSchedule("anota que a cron do servidor quebrou", undefined);
    await dispatcher.run("r1");
    expect(jev.ask).toHaveBeenCalledTimes(1);
    expect(store.require("r1")).toMatchObject({ dispatch: { route: "write" } });
  });

  test.each(["crie uma tarefa de corrida", "monta o cronograma de estudos", "liga o cronômetro", "li uma crônica hoje"])(
    "sem citar, o agente nao e chamado: %s",
    async (prompt) => {
      const { jev, dispatcher, reply } = withSchedule(prompt, { message: "Criei.", awaitsReply: false });
      await dispatcher.run("r1");
      expect(reply).not.toHaveBeenCalled();
      expect(jev.ask).toHaveBeenCalledTimes(1);
    },
  );

  test("ao atender uma execucao agendada, citar cron nao cria outra rotina", async () => {
    const { dispatcher, reply } = withSchedule("registre que a cron rodou", undefined, "cron_run");
    await dispatcher.run("r1");
    expect(reply).not.toHaveBeenCalled();
  });
});
