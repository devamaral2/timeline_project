/**
 * Fixtures da recusa por dado sensível (#448): os textos dos contratos (que o app porta para as telas de execução), o corpo
 * do 400 da API e o pedido que o worker recusou, validado pelo `requestSchema`.
 */
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { SENSITIVE_DATA_KINDS, SENSITIVE_DATA_SEND_ANYWAY, sensitiveDataRunText, sensitiveDataSavedText, sensitiveDataText } from "../../../packages/contracts/src/agent/sensitive-data";
import { PERSONAL_PROJECT } from "./project";

const RUN_ERRORS = [
  ...SENSITIVE_DATA_KINDS.map((kind) => `sensitive_data: the request carries a sensitive value (${kind})`),
  "sensitive_data: the request carries a sensitive value (other)",
  "internal: boom (password)",
  "",
];

const refused = requestSchema.parse({
  id: "req-ed",
  kind: "request",
  route: "steps",
  status: "failed",
  title: "Pedido recusado",
  text: "o cartão é este",
  errorCode: "sensitive_data",
  message: sensitiveDataSavedText("card"),
  project: PERSONAL_PROJECT,
  createdAt: "2026-09-14T14:00:00.000Z",
  updatedAt: "2026-09-14T14:00:05.000Z",
  steps: [],
  entities: [],
});

export function sensitiveDataFixtures() {
  return {
    "sensitive-data": {
      sendAnyway: SENSITIVE_DATA_SEND_ANYWAY,
      text: SENSITIVE_DATA_KINDS.map((kind) => ({ args: [kind], result: sensitiveDataText(kind) })),
      savedText: SENSITIVE_DATA_KINDS.map((kind) => ({ args: [kind], result: sensitiveDataSavedText(kind) })),
      runText: RUN_ERRORS.map((error) => ({ args: [error], result: sensitiveDataRunText(error) ?? null })),
    },
    "sensitive-data-refusal": { error: sensitiveDataText("password"), code: "sensitive_data", kind: "password" },
    "sensitive-data-refused-request": refused,
  };
}
