/**
 * Fixtures do modelo num computador da pessoa (ADR 0107): um provedor como os outros, `machine-<id do computador>`, com o nome do
 * computador na conexão. As opções de modelo com o computador ligado (escolhido ou padrão) e desligado, o pedido comum que o
 * modelo dele atende, o que falha sem o computador e as conversas antigas do programa `local-model`, que só se leem.
 */
import { modelOptionsSchema, requestSchema } from "../../../packages/contracts/src/schemas";
import { companiesOf } from "./model-companies";
import { PERSONAL_PROJECT } from "./project";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MACHINE_PROVIDER = `machine-${ID(1)}`;
const REQUEST_ID = ID(101);
const EFFORTS = ["low", "medium", "high", "max"];

const SERVER = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } as const;
const ON_MACHINE = { provider: MACHINE_PROVIDER, model: "bonsai-2-9b", effort: "medium" } as const;

const SERVER_COMPANIES = companiesOf({
  providers: [{ id: "anthropic", name: "Anthropic", models: [{ id: "claude-sonnet-5-5", name: "Sonnet 5.5" }], defaultModel: "claude-sonnet-5-5" }],
  efforts: EFFORTS,
});
const MACHINE_COMPANY = {
  id: "prism-ml",
  name: "PrismML",
  models: [{
    id: "prism-ml/bonsai-2-9b",
    name: "Bonsai 2 9B",
    connections: [{ provider: MACHINE_PROVIDER, name: "mesa-linux", model: "bonsai-2-9b", efforts: ["none", "medium"], fast: false, ultracode: false }],
  }],
};
const ON = [...SERVER_COMPANIES, MACHINE_COMPANY];

/** O computador que não respondeu: a frase é a do servidor, com o nome dele. */
const OFFLINE = "O computador mesa-linux não respondeu. Abra o Candeia nele e tente de novo, ou escolha outro modelo.";

const request = (patch: Record<string, unknown>) =>
  requestSchema.parse({
    id: REQUEST_ID, kind: "request", route: "model", status: "running", title: "Quanto é 2 + 2?", text: "Quanto é 2 + 2?", model: ON_MACHINE,
    project: PERSONAL_PROJECT, createdAt: "2026-12-25T11:58:00.000Z", updatedAt: "2026-12-25T11:59:00.000Z", steps: [], entities: [], ...patch,
  });

/** Uma conversa antiga do programa `local-model`: o app não a continua. */
const oldLocal = (status: "completed" | "failed", message: string, errorCode?: string) =>
  requestSchema.parse({
    id: REQUEST_ID, kind: "chat", route: "local", status, title: "Quanto é 2 + 2?", text: "Quanto é 2 + 2?", message, errorCode,
    project: PERSONAL_PROJECT, createdAt: "2026-12-25T11:58:00.000Z", updatedAt: "2026-12-25T11:59:00.000Z", steps: [], entities: [],
    turnId: REQUEST_ID, local: { program: "local-model", model: "Bonsai 2 9B" },
    turns: [{
      id: REQUEST_ID, runId: "run-local-1", route: "local", status, text: "Quanto é 2 + 2?", createdAt: "2026-12-25T11:58:00.000Z",
      finishedAt: "2026-12-25T11:58:30.000Z", message, errorCode, steps: [], entities: [],
    }],
  });

export function machineModelFixtures(): Record<string, unknown> {
  return {
    /** O computador ligado: o modelo dele vem nas opções, sob a empresa, com o nome do computador na conexão. */
    "machine-model-options": modelOptionsSchema.parse({ default: SERVER, companies: ON }),
    /** O modelo do computador como o padrão da pessoa. */
    "machine-model-options-default": modelOptionsSchema.parse({ default: ON_MACHINE, companies: ON }),
    /** Desligado: sai das opções, e o padrão da pessoa vem em `unavailableDefault`. */
    "machine-model-options-off": modelOptionsSchema.parse({ default: SERVER, unavailableDefault: ON_MACHINE, companies: SERVER_COMPANIES }),
    "machine-model-accepted": { requestId: REQUEST_ID },
    "machine-model-request-running": request({}),
    "machine-model-request-done": request({ status: "completed", message: "4." }),
    "machine-model-request-offline": request({ status: "failed", errorCode: "machine_offline", message: OFFLINE }),
    "chat-open-local-model": oldLocal("completed", "4."),
    "chat-open-local-model-failed": oldLocal(
      "failed", "O computador não respondeu a tempo. A mensagem não foi processada: abra o app dele e envie de novo.", "internal",
    ),
  };
}
