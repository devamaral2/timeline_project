/**
 * Fixtures da área de execuções de agente (S31b, spec 346): as respostas de `GET /api/agent-runs` e de
 * `GET /api/agent-runs/{id}` validadas pelos schemas do contrato e as saídas das funções do web que dão nome à execução
 * (`runTitle`, `durationLabel`, `runPhase`, `runKindMeta`, `agentRunStatusName`). A porta Kotlin é conferida contra elas.
 */
import { agentRunDetailSchema, agentRunSchema } from "../../../packages/contracts/src/schemas";
import { durationLabel, runMeta, runPhase, runTitle } from "../../../apps/web/src/lib/agent-runs/run-extras";
import { runKindMeta } from "../../../apps/web/src/lib/agent-runs/run-kinds";
import { agentRunStatusName } from "../../../apps/web/src/lib/agent-runs/run-list";
import { PERSONAL_PROJECT } from "./project";

const at = (time: string) => `2026-12-04T${time}.000Z`;

function run(input: Record<string, unknown> & { id: string; kind: string }) {
  return agentRunSchema.parse({
    status: "succeeded",
    prompt: "",
    projectId: null,
    result: null,
    error: null,
    createdAt: at("13:00:00"),
    startedAt: at("13:00:05"),
    finishedAt: at("13:01:05"),
    phase: null,
    conversationId: null,
    meta: {},
    ...input,
  });
}

function detail(input: Parameters<typeof run>[0], project: typeof PERSONAL_PROJECT | null = null) {
  return agentRunDetailSchema.parse({ ...run(input), project, tasks: [], artifacts: [] });
}

/** A lista de `GET /api/agent-runs`, da mais nova para a mais antiga: um de cada tipo que a tela nomeia, e um tipo que ela não conhece. */
const runs = [
  run({ id: "run-deploy", kind: "deploy", status: "running", finishedAt: null, meta: { title: "Deploy 09a2a33" } }),
  run({ id: "run-scheduled", kind: "scheduled-run", status: "failed", prompt: "Resumir os e-mails da noite\nem três linhas", error: "Sem resposta do modelo", phase: "interrupted", meta: { scheduledTaskId: "sched-1", attempt: 2 } }),
  run({ id: "run-chat", kind: "chat-turn", prompt: "Como estão meus treinos?", conversationId: "conv-1" }),
  run({ id: "run-queued", kind: "transcription", status: "queued", prompt: "https://youtu.be/dQw4w9WgXcQ", startedAt: null, finishedAt: null, phase: "awaiting_transcription", meta: { url: "https://youtu.be/dQw4w9WgXcQ" } }),
  run({ id: "run-future", kind: "novo-tipo", prompt: "x".repeat(120) }),
];

const detailDeploy = detail({ id: "run-deploy", kind: "deploy", status: "running", finishedAt: null, meta: { title: "Deploy 09a2a33" } }, PERSONAL_PROJECT);
const detailScheduled = detail({ id: "run-scheduled", kind: "scheduled-run", status: "failed", prompt: "Resumir os e-mails da noite", error: "Sem resposta do modelo", meta: { scheduledTaskId: "sched-1", attempt: 2 } }, PERSONAL_PROJECT);
const detailChat = detail({ id: "run-chat", kind: "chat-turn", prompt: "Como estão meus treinos?", conversationId: "conv-1" });

const derived = (item: ReturnType<typeof run>) => ({
  id: item.id,
  title: runTitle(item),
  kindLabel: runKindMeta(item.kind).label,
  reviewable: runKindMeta(item.kind).reviewable,
  statusName: agentRunStatusName(item.status),
  phase: runPhase(item),
  duration: durationLabel(item.startedAt, item.finishedAt),
  scheduledTaskId: runMeta(item).scheduledTaskId ?? null,
  attempt: runMeta(item).attempt ?? null,
});

export function agentRunFixtures(): Record<string, unknown> {
  return {
    "agent-runs-list": runs,
    "agent-runs-empty": [],
    "agent-run-deploy": detailDeploy,
    "agent-run-scheduled": detailScheduled,
    "agent-run-chat": detailChat,
    /** O deploy que terminou: a releitura que para o relógio da tela. */
    "agent-run-deploy-done": detail({ id: "run-deploy", kind: "deploy", status: "succeeded", meta: { title: "Deploy 09a2a33" } }, PERSONAL_PROJECT),
    "agent-runs-model": runs.map(derived),
  };
}
