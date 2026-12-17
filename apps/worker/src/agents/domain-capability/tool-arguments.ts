import { agentToolArguments } from "@repo/domain";

// A leitura dos argumentos de `apply_changes` e das edicoes mora no dominio (`packages/domain/src/agent/tool-arguments.ts`): o
// `apps/api` a usa na rota `POST /api/agent/changes`, por onde o MCP do app grava o lote (ADR 0053). O worker segue lendo daqui.
export type Params = agentToolArguments.Params;
export const {
  BODY_MAX,
  NAME_MAX,
  objectList,
  onlyKeys,
  optionalInstant,
  optionalLimit,
  optionalTags,
  optionalText,
  parseArtifactEdit,
  parseArtifactUpdate,
  parseNewSeries,
  parseNewTask,
  parseNote,
  parseSeriesEdit,
  parseTaskEdit,
  parseTaskUpdate,
  required,
} = agentToolArguments;
