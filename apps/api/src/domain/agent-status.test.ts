import { describe, expect, test } from "vitest";
import { AGENT_STATUSES, HUMAN_STATUSES, SITUATIONS } from "./sets";
import {
  CHAT_REOPENABLE_AGENT_STATUSES,
  FINAL_AGENT_STATUSES,
  IN_PROGRESS_AGENT_STATUSES,
  OPEN_AGENT_STATUSES,
  SUCCESS_AGENT_STATUSES,
  TURN_AGENT_STATUSES,
  agentStatusesBefore,
  canTransitionAgentStatus,
  isFinalAgentStatus,
  isInProgressAgentStatus,
  isOpenAgentStatus,
  isSuccessAgentStatus,
  acceptsSituation,
  REVIEW_SITUATION_ON_CLOSE,
  reviewChoiceOf,
  reviewFlagsOf,
  situationOnClose,
  startStatusOf,
} from "./agent-status";

describe("conjunto de status de agente", () => {
  test("tem os dez status proprios e o que espera a transcricao", () => {
    expect([...AGENT_STATUSES]).toEqual([
      "preparing",
      "queued",
      "starting",
      "running",
      "waiting",
      "awaiting_transcription",
      "completed",
      "interrupted",
      "failed",
      "cancelled",
      "rolled_back",
    ]);
  });

  test("nenhum status de agente e igual a um de pessoa", () => {
    const human: readonly string[] = HUMAN_STATUSES;
    expect(AGENT_STATUSES.filter((status) => human.includes(status))).toEqual([]);
  });
});

describe("grupos de status de agente", () => {
  test("guardam os valores da spec", () => {
    expect([...OPEN_AGENT_STATUSES]).toEqual(["preparing", "queued", "starting", "running", "waiting", "awaiting_transcription"]);
    expect([...IN_PROGRESS_AGENT_STATUSES]).toEqual(["preparing", "queued", "starting", "running", "awaiting_transcription"]);
    expect([...FINAL_AGENT_STATUSES]).toEqual(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);
    expect([...SUCCESS_AGENT_STATUSES]).toEqual(["completed"]);
  });

  test("cada status do conjunto e aberto ou final, nunca os dois", () => {
    for (const status of AGENT_STATUSES) {
      expect(isOpenAgentStatus(status) !== isFinalAgentStatus(status)).toBe(true);
    }
  });

  test("em andamento esta dentro do aberto e sucesso dentro do final", () => {
    for (const status of AGENT_STATUSES) {
      if (isInProgressAgentStatus(status)) expect(isOpenAgentStatus(status)).toBe(true);
      if (isSuccessAgentStatus(status)) expect(isFinalAgentStatus(status)).toBe(true);
    }
  });

  test.each([
    ["preparing", { open: true, inProgress: true, final: false, success: false }],
    ["queued", { open: true, inProgress: true, final: false, success: false }],
    ["starting", { open: true, inProgress: true, final: false, success: false }],
    ["running", { open: true, inProgress: true, final: false, success: false }],
    ["waiting", { open: true, inProgress: false, final: false, success: false }],
    ["awaiting_transcription", { open: true, inProgress: true, final: false, success: false }],
    ["completed", { open: false, inProgress: false, final: true, success: true }],
    ["interrupted", { open: false, inProgress: false, final: true, success: false }],
    ["failed", { open: false, inProgress: false, final: true, success: false }],
    ["cancelled", { open: false, inProgress: false, final: true, success: false }],
    ["rolled_back", { open: false, inProgress: false, final: true, success: false }],
    ["done", { open: false, inProgress: false, final: false, success: false }],
    ["cancel", { open: false, inProgress: false, final: false, success: false }],
    ["todo", { open: false, inProgress: false, final: false, success: false }],
  ])("%s", (status, expected) => {
    expect({
      open: isOpenAgentStatus(status),
      inProgress: isInProgressAgentStatus(status),
      final: isFinalAgentStatus(status),
      success: isSuccessAgentStatus(status),
    }).toEqual(expected);
  });
});

describe("transicoes de status de agente", () => {
  test.each([
    ["preparing", ["queued", "running", "failed", "cancelled"]],
    ["queued", ["starting", "running", "failed", "cancelled"]],
    ["starting", ["running", "failed", "cancelled"]],
    ["running", ["waiting", "completed", "failed", "interrupted"]],
    ["waiting", ["running", "failed", "cancelled"]],
    ["awaiting_transcription", ["running", "failed", "cancelled"]],
    ["completed", ["rolled_back"]],
    ["interrupted", ["rolled_back"]],
    ["failed", ["rolled_back"]],
    ["cancelled", []],
    ["rolled_back", []],
  ] as const)("de %s aceita so %j", (from, accepted) => {
    const allowed = AGENT_STATUSES.filter((to) => canTransitionAgentStatus(from, to));
    expect(allowed).toEqual(AGENT_STATUSES.filter((to) => (accepted as readonly string[]).includes(to)));
  });

  test("um status final so segue para rolled_back, e cancelado nunca reabre", () => {
    for (const from of FINAL_AGENT_STATUSES) {
      for (const to of AGENT_STATUSES) {
        if (to !== "rolled_back") expect(canTransitionAgentStatus(from, to)).toBe(false);
      }
    }
  });

  test("agentStatusesBefore lista de onde se chega a um status", () => {
    expect(agentStatusesBefore("running")).toEqual(["preparing", "queued", "starting", "waiting", "awaiting_transcription"]);
    expect(agentStatusesBefore("completed")).toEqual(["running"]);
    expect(agentStatusesBefore("interrupted")).toEqual(["running"]);
    expect(agentStatusesBefore("cancelled")).toEqual(["preparing", "queued", "starting", "waiting", "awaiting_transcription"]);
    expect(agentStatusesBefore("failed")).toEqual(["preparing", "queued", "starting", "running", "waiting", "awaiting_transcription"]);
    expect(agentStatusesBefore("preparing")).toEqual([]);
    expect(agentStatusesBefore("awaiting_transcription")).toEqual([]);
  });

  test("o worker do turno aceita queued, starting e running", () => {
    expect([...TURN_AGENT_STATUSES]).toEqual(["queued", "starting", "running"]);
  });
});

describe("situacao da tarefa de agente", () => {
  test("sao tres, e o pedido que fecha nasce para revisar", () => {
    expect([...SITUATIONS]).toEqual(["to_review", "reviewed", "bookmarked"]);
    expect(REVIEW_SITUATION_ON_CLOSE).toBe("to_review");
  });

  test.each(FINAL_AGENT_STATUSES)("o pedido de agente %s aceita situacao", (status) => {
    expect(acceptsSituation({ actor: "agent", kind: "request", status })).toBe(true);
    expect(acceptsSituation({ actor: "agent", kind: "build_request", status })).toBe(true);
  });

  test.each(OPEN_AGENT_STATUSES)("a tarefa de agente %s ainda aberta nao aceita", (status) => {
    expect(acceptsSituation({ actor: "agent", kind: "request", status })).toBe(false);
  });

  test("fechar um pedido deixa a situacao para revisar, menos nos tipos que nunca tem situacao", () => {
    expect(situationOnClose("request", "completed")).toBe("to_review");
    expect(situationOnClose("review_request", "completed")).toBe("to_review");
    for (const kind of (["step", "cron", "cron_run", "save_content", "save_content_with_transcription"] as const)) {
      expect(situationOnClose(kind, "completed")).toBeUndefined();
    }
  });

  test("a conversa de chat fecha revisada, a menos que a pessoa desligue \"Pular revisao\"", () => {
    expect(situationOnClose("chat", "completed")).toBe("reviewed");
    expect(situationOnClose("chat", "completed", true)).toBe("reviewed");
    expect(situationOnClose("chat", "completed", false)).toBe("to_review");
    expect(situationOnClose("request", "completed", true)).toBe("to_review");
  });

  test("so o turno que terminou bem pula a revisao: falha, interrupcao e cancelamento vao para revisar, com a opcao ligada ou ausente", () => {
    for (const status of FINAL_AGENT_STATUSES) {
      const skipped = isSuccessAgentStatus(status) ? "reviewed" : "to_review";
      expect({ status, situation: situationOnClose("chat", status) }).toEqual({ status, situation: skipped });
      expect({ status, situation: situationOnClose("chat", status, true) }).toEqual({ status, situation: skipped });
      expect({ status, situation: situationOnClose("chat", status, false) }).toEqual({ status, situation: "to_review" });
    }
  });

  test("a conversa guardada fecha guardada em todo fim de turno, e a escolha tem tres estados que se excluem", () => {
    for (const status of FINAL_AGENT_STATUSES) {
      // Guardada ligada: guardada continua guardada, mesmo no turno que falhou, foi interrompido ou cancelado.
      expect({ status, situation: situationOnClose("chat", status, false, true) }).toEqual({ status, situation: "bookmarked" });
      // Se um registro antigo ou editado a mao trouxer as duas flags, Guardada vence: a conversa guardada nao se perde.
      expect({ status, situation: situationOnClose("chat", status, true, true) }).toEqual({ status, situation: "bookmarked" });
      expect({ status, situation: situationOnClose("chat", status, false, false) }).toEqual({ status, situation: "to_review" });
    }
    expect(situationOnClose("chat", "completed", true, false)).toBe("reviewed");
    expect(situationOnClose("request", "completed", false, true)).toBe("to_review");
  });

  test("as tres escolhas da conversa viram as duas flags e voltam", () => {
    expect(reviewFlagsOf("reviewed")).toEqual({ skipReview: true, bookmarked: false });
    expect(reviewFlagsOf("bookmarked")).toEqual({ skipReview: false, bookmarked: true });
    expect(reviewFlagsOf("to_review")).toEqual({ skipReview: false, bookmarked: false });
    expect(reviewChoiceOf({})).toBe("reviewed");
    expect(reviewChoiceOf({ skipReview: false })).toBe("to_review");
    expect(reviewChoiceOf({ skipReview: true, bookmarked: true })).toBe("bookmarked");
  });

  test("passo, tarefa agendada, execucao agendada e tarefa de pessoa nao aceitam, mesmo num status final", () => {
    expect(acceptsSituation({ actor: "agent", kind: "step", status: "completed" })).toBe(false);
    expect(acceptsSituation({ actor: "agent", kind: "cron", status: "completed" })).toBe(false);
    expect(acceptsSituation({ actor: "agent", kind: "cron_run", status: "completed" })).toBe(false);
    expect(acceptsSituation({ actor: "agent", kind: "save_content", status: "completed" })).toBe(false);
    expect(acceptsSituation({ actor: "agent", kind: "save_content_with_transcription", status: "failed" })).toBe(false);
    expect(acceptsSituation({ actor: "human", kind: "common", status: "done" })).toBe(false);
    expect(acceptsSituation({ actor: "human", kind: "common", status: undefined })).toBe(false);
  });

  test("a conversa de chat volta a andar do fim de qualquer turno, e a tabela de transicoes nao ganha essa volta", () => {
    expect([...CHAT_REOPENABLE_AGENT_STATUSES].sort()).toEqual(["cancelled", "completed", "failed", "interrupted"]);
    for (const status of CHAT_REOPENABLE_AGENT_STATUSES) {
      expect(FINAL_AGENT_STATUSES).toContain(status);
      // Um pedido que nao e conversa nunca reabre: so a conversa faz esta volta, por fora da tabela.
      expect(canTransitionAgentStatus(status, "queued")).toBe(false);
      expect(canTransitionAgentStatus(status, "preparing")).toBe(false);
    }
    expect(CHAT_REOPENABLE_AGENT_STATUSES).not.toContain("rolled_back");
  });

  test("o turno novo comeca no status inicial da rota dele", () => {
    expect(startStatusOf("steps")).toBe("preparing");
    for (const route of (["hermes", "model", "voice", "food"] as const)) expect(startStatusOf(route)).toBe("queued");
  });
});
