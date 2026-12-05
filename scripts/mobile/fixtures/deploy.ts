/**
 * Fixtures do detalhe da tarefa de deploy (ADR 0031): as respostas de `GET /api/tasks/{id}/deploy` validadas pelo
 * `deployRunSnapshotSchema`, a tarefa de deploy de `GET /api/tasks/{id}` validada pelo `taskSchema` e as saídas das
 * regras puras do web (`apps/web/src/lib/deploy/deploy-run-model.ts`) para execuções que cobrem os sete estados de
 * etapa. A porta Kotlin (`domain/deploy/DeployRunModel.kt`) é conferida contra elas.
 */
import { deployRunSnapshotSchema, taskSchema } from "../../../packages/contracts/src/schemas";
import { formatTime } from "../../../packages/timeline/src/format-date";
import {
  deployDurationLabel,
  deployFailure,
  deployProgress,
  deployRunElapsedMs,
  deployRunFacts,
  deployRunStatusLabel,
  deploySessionDurationMs,
  deploySessionProgress,
  deploySessionState,
  deploySessionStateLabel,
  deployStartedLine,
  deployStepDurationMs,
  deployStepStateLabel,
  isDeployRunning,
  openSessionId,
  selectedStepId,
} from "../../../apps/web/src/lib/deploy/deploy-run-model";
import { PERSONAL_PROJECT } from "./project";

const STEP_STATES = ["pending", "running", "passed", "failed", "stopped", "warning", "skipped"] as const;
const SESSION_STATES = ["failed", "running", "stopped", "passed", "pending"] as const;
const RUN_STATUSES = ["running", "completed", "failed", "interrupted"] as const;

type StepState = (typeof STEP_STATES)[number];
type StepInput = { id: string; state: StepState; startedAt?: string; finishedAt?: string; note?: string; light?: boolean };

const at = (time: string) => `2026-12-04T${time}.000Z`;

const step = ({ id, state, startedAt, finishedAt, note, light }: StepInput) => ({
  id, name: id, state, light: light ?? false, startedAt: startedAt ?? null, finishedAt: finishedAt ?? null, note: note ?? null, logBytes: 0,
});
const session = (id: string, title: string, steps: StepInput[]) => ({ id, title, steps: steps.map(step) });

function snapshot(overrides: Record<string, unknown> & { sessions: ReturnType<typeof session>[] }) {
  return deployRunSnapshotSchema.parse({
    commit: "09a2a336f1c0d5e8b7a6f5e4d3c2b1a098765432",
    message: "Merge pull request #248",
    trigger: "timer",
    startedAt: at("13:00:05"),
    finishedAt: null,
    status: "running",
    conclusion: null,
    ...overrides,
  });
}

/** Em curso: as verificações passaram, o unit e o build rodam juntos, o resto está na fila. */
const running = snapshot({
  sessions: [
    session("checks", "Verificações", [
      { id: "biome", state: "passed", startedAt: at("13:00:10"), finishedAt: at("13:00:40") },
      { id: "typecheck", state: "passed", startedAt: at("13:00:10"), finishedAt: at("13:01:15") },
    ]),
    session("unit-build", "Unit e build", [
      { id: "unit", state: "running", startedAt: at("13:01:20") },
      { id: "build", state: "running", startedAt: at("13:01:20") },
    ]),
    session("publish", "Publicação e deploy", [
      { id: "deploy", state: "pending" },
      { id: "apk-drive", state: "pending", light: true },
    ]),
  ],
});

/** Um pouco depois do em curso: o unit e o build terminaram e o deploy roda; a sessão aberta que acompanha o pipeline muda. */
const publishing = snapshot({
  sessions: [
    running.sessions[0],
    session("unit-build", "Unit e build", [
      { id: "unit", state: "passed", startedAt: at("13:01:20"), finishedAt: at("13:04:00") },
      { id: "build", state: "passed", startedAt: at("13:01:20"), finishedAt: at("13:03:30") },
    ]),
    session("publish", "Publicação e deploy", [
      { id: "deploy", state: "running", startedAt: at("13:04:05") },
      { id: "apk-drive", state: "pending", light: true },
    ]),
  ],
});

/** Falhou antes do deploy: a etapa que falhou, a que o pipeline derrubou e as que nunca rodaram. */
const failed = snapshot({
  status: "failed",
  finishedAt: at("13:09:00"),
  conclusion: "Os testes falharam: nada foi publicado nem implantado.",
  sessions: [
    session("checks", "Verificações", [{ id: "biome", state: "passed", startedAt: at("13:00:10"), finishedAt: at("13:00:40") }]),
    session("unit-build", "Unit e build", [
      { id: "unit", state: "failed", startedAt: at("13:01:20"), finishedAt: at("13:07:20"), note: "3 testes falharam" },
      { id: "build", state: "stopped", startedAt: at("13:01:20"), finishedAt: at("13:07:20") },
    ]),
    session("publish", "Publicação e deploy", [
      { id: "deploy", state: "skipped" },
      { id: "apk-drive", state: "skipped", light: true },
    ]),
  ],
});

/** Concluído, com etapa leve em aviso, uma pulada com razão e o teste do mobile presente. */
const completed = snapshot({
  status: "completed",
  finishedAt: at("13:12:30"),
  conclusion: "Deploy concluído.",
  trigger: "manual",
  sessions: [
    session("checks", "Verificações", [
      { id: "biome", state: "passed", startedAt: at("13:00:10"), finishedAt: at("13:00:40") },
      { id: "mobile", state: "passed", startedAt: at("13:00:10"), finishedAt: at("13:03:00") },
    ]),
    session("publish", "Publicação e deploy", [
      { id: "deploy", state: "passed", startedAt: at("13:10:00"), finishedAt: at("13:12:00") },
      { id: "apk-drive", state: "warning", light: true, startedAt: at("13:10:00"), finishedAt: at("13:12:30"), note: "Drive indisponível" },
      { id: "extension", state: "skipped", light: true, note: "a extensão não mudou" },
    ]),
  ],
});

/** O pipeline caiu: as etapas que rodavam viram interrompidas e nada foi implantado. */
const interrupted = snapshot({
  status: "interrupted",
  finishedAt: at("13:20:00"),
  sessions: [
    session("unit-build", "Unit e build", [
      { id: "unit", state: "stopped", startedAt: at("13:01:20"), finishedAt: at("13:20:00") },
    ]),
    session("publish", "Publicação e deploy", [{ id: "deploy", state: "pending" }]),
  ],
});

const RUNS = { running, publishing, failed, completed, interrupted };

/** A tarefa de deploy: agente, sem situação, no projeto padrão, com o nome montado pela API. */
function deployTask(overrides: Record<string, unknown> = {}) {
  return taskSchema.parse({
    id: "deploy-1",
    actor: "agent",
    kind: "deploy",
    status: "running",
    priority: "medium",
    name: "Deploy braid 04/12/2026 10:00:05",
    description: "",
    project: PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    startedAt: at("13:00:05"),
    createdAt: at("13:00:05"),
    updatedAt: at("13:01:20"),
    artifacts: [],
    subtaskIds: [],
    requests: [],
    ...overrides,
  });
}

type Snapshot = ReturnType<typeof snapshot>;
type Session = Snapshot["sessions"][number];

const NOW = new Date(at("13:03:05"));
const nowAt = (offsetSeconds: number) => new Date(NOW.getTime() + offsetSeconds * 1000);

const allSessions = Object.values(RUNS).flatMap((run) => run.sessions);
const emptySession = session("empty", "Vazia", []);
const SESSIONS: Session[] = [
  ...allSessions,
  emptySession,
  session("all-skipped", "Todas puladas", [{ id: "a", state: "skipped" }, { id: "b", state: "skipped" }]),
  session("only-stopped", "Só interrompida", [{ id: "a", state: "stopped" }]),
  session("stopped-and-pending", "Interrompida e na fila", [{ id: "a", state: "stopped" }, { id: "b", state: "pending" }]),
  session("stopped-and-running", "Interrompida e roda", [{ id: "a", state: "stopped" }, { id: "b", state: "running" }]),
  session("only-warning", "Só aviso", [{ id: "a", state: "warning" }]),
  session("passed-and-pending", "Feita e na fila", [{ id: "a", state: "passed" }, { id: "b", state: "pending" }]),
  session("failed-and-running", "Falhou e roda", [{ id: "a", state: "failed" }, { id: "b", state: "running" }]),
  session("running-and-pending", "Roda e na fila", [{ id: "a", state: "running" }, { id: "b", state: "pending" }]),
];

const SESSION_LISTS: Session[][] = [
  [],
  [emptySession],
  [SESSIONS[0], SESSIONS[1]],
  ...Object.values(RUNS).map((run) => run.sessions),
  [session("a", "A", [{ id: "x", state: "failed" }]), session("b", "B", [{ id: "y", state: "failed" }])],
  [session("a", "A", [{ id: "x", state: "running" }]), session("b", "B", [{ id: "y", state: "failed" }])],
  [session("a", "A", [{ id: "x", state: "passed" }]), session("b", "B", [{ id: "y", state: "passed" }])],
];

const DURATIONS_MS = [-5_000, 0, 999, 1_000, 42_000, 59_999, 60_000, 65_000, 599_999, 3_599_999, 3_600_000, 3_725_000, 7_325_000];

export function deployFixtures() {
  return {
    "deploy-run-running": running,
    "deploy-run-publishing": publishing,
    "deploy-run-failed": failed,
    "deploy-run-completed": completed,
    "deploy-run-interrupted": interrupted,
    "task-detail-deploy": deployTask(),
    "task-detail-deploy-failed": deployTask({ status: "failed", updatedAt: at("13:09:00"), revision: 2 }),
    "deploy-model": {
      deployStepStateLabel: STEP_STATES.map((state) => ({ args: [state], result: deployStepStateLabel(state) })),
      deploySessionStateLabel: SESSION_STATES.map((state) => ({ args: [state], result: deploySessionStateLabel(state) })),
      deployRunStatusLabel: RUN_STATUSES.map((status) => ({ args: [status], result: deployRunStatusLabel(status) })),
      deploySessionState: SESSIONS.map((item) => ({ args: [item], result: deploySessionState(item) })),
      openSessionId: SESSION_LISTS.map((sessions) => ({ args: [sessions], result: openSessionId(sessions) })),
      selectedStepId: SESSIONS.map((item) => ({ args: [item], result: selectedStepId(item) })),
      deploySessionProgress: SESSIONS.map((item) => ({ args: [item], result: deploySessionProgress(item) })),
      deployProgress: [
        ...Object.values(RUNS),
        snapshot({ sessions: [session("a", "A", [{ id: "x", state: "running" }])] }),
        snapshot({ sessions: [] }),
      ].map((run) => ({ args: [run], result: deployProgress(run) })),
      deployDurationLabel: DURATIONS_MS.map((ms) => ({ args: [ms], result: deployDurationLabel(ms) })),
      deployStepDurationMs: Object.values(RUNS)
        .flatMap((run) => run.sessions.flatMap((item) => item.steps))
        .flatMap((item) => [0, 120].map((seconds) => ({ args: [item, nowAt(seconds).toISOString()], result: deployStepDurationMs(item, nowAt(seconds)) }))),
      deploySessionDurationMs: SESSIONS.flatMap((item) =>
        [0, 120].map((seconds) => ({ args: [item, nowAt(seconds).toISOString()], result: deploySessionDurationMs(item, nowAt(seconds)) })),
      ),
      deployRunElapsedMs: Object.values(RUNS).flatMap((run) =>
        [0, 120].map((seconds) => ({ args: [run, nowAt(seconds).toISOString()], result: deployRunElapsedMs(run, nowAt(seconds)) })),
      ),
      isDeployRunning: Object.values(RUNS).map((run) => ({ args: [run], result: isDeployRunning(run) })),
      deployRunFacts: Object.values(RUNS).map((run) => ({ args: [run], result: deployRunFacts(run) })),
      deployStartedLine: [
        ...Object.values(RUNS),
        // Falhou com o deploy rodando (parou depois de implantar), e falhou sem etapa de deploy: sem "Nada foi implantado".
        snapshot({ status: "failed", finishedAt: at("13:12:00"), sessions: [session("publish", "Publicação", [{ id: "deploy", state: "failed" }])] }),
        snapshot({ status: "failed", finishedAt: at("13:02:00"), sessions: [session("checks", "Verificações", [{ id: "biome", state: "failed" }])] }),
        snapshot({ status: "failed", finishedAt: null, sessions: [] }),
      ].map((run) => ({ args: [run], result: deployStartedLine(run, formatTime) })),
      deployFailure: [...Object.values(RUNS), snapshot({ status: "failed", conclusion: null, sessions: [] })].map((run) => ({
        args: [run],
        result: deployFailure(run),
      })),
    },
  };
}
