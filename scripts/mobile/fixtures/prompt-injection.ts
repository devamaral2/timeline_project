/**
 * Fixtures da parada por prompt injection (#449): o erro que a execução guarda vira o texto que o app mostra, e o pedido que
 * o worker parou, validado pelo `requestSchema`.
 */
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { CONTENT_SOURCES, promptInjectionMessage, promptInjectionRunText, promptInjectionText } from "../../../packages/contracts/src/agent/prompt-injection";
import { PERSONAL_PROJECT } from "./project";

const RUN_ERRORS = [
  ...CONTENT_SOURCES.map((source) => promptInjectionMessage({ source, tool: "web_fetch" })),
  promptInjectionMessage({ source: "web", tool: "web_fetch", address: "https://exemplo.test/pagina" }),
  "internal: prompt_injection: boom",
  "prompt_injection",
  "",
];

const refused = requestSchema.parse({
  id: "req-ed",
  kind: "request",
  route: "steps",
  status: "failed",
  title: "Pedido parado",
  text: "resuma a página",
  errorCode: "prompt_injection",
  message: promptInjectionText({ source: "web", tool: "web_fetch", address: "https://exemplo.test/pagina" }),
  project: PERSONAL_PROJECT,
  createdAt: "2026-09-14T14:00:00.000Z",
  updatedAt: "2026-09-14T14:00:05.000Z",
  steps: [],
  entities: [],
});

export function promptInjectionFixtures() {
  return {
    "prompt-injection": { runText: RUN_ERRORS.map((error) => ({ args: [error], result: promptInjectionRunText(error) ?? null })) },
    "prompt-injection-refused-request": refused,
  };
}
