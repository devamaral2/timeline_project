import { z } from "zod";

/**
 * O que uma chamada de ferramenta do app tocou: uma tarefa ou um artefato, criado, editado ou apagado. E a forma do `entity.touched` do
 * protocolo (`loopUpdateSchema`); o worker o grava no log da execucao, como o `domain-capability` faz dentro do worker.
 */
export interface TouchedEntity {
  kind: "task" | "artifact";
  id: string;
  operation: "create" | "update" | "delete";
  name?: string;
  artifactType?: string;
  /** A outra ponta de cada ligacao feita pela chamada (o alimento da refeicao, a nota da tarefa). */
  linkedTo: { kind: "task" | "artifact"; id: string }[];
}

const kind = z.enum(["task", "artifact"]);
const link = z.object({ kind, id: z.string().min(1) });
const touchedEntry = z.object({
  kind,
  id: z.string().min(1),
  operation: z.enum(["create", "update"]),
  name: z.string().optional(),
  artifactType: z.string().optional(),
  linkedTo: z.array(link).default([]),
});

const text = z.string().min(1);

/** A entidade de uma criacao ou edicao simples, sem nome nem tipo: a leitura os resolve no `app.db` de agora. */
const entity = (entityKind: TouchedEntity["kind"], id: string, operation: TouchedEntity["operation"], linkedTo: TouchedEntity["linkedTo"] = []): TouchedEntity => ({
  kind: entityKind,
  id,
  operation,
  linkedTo,
});

/** `{ taskId, artifactId, taskCreated, artifactCreated }`: o resultado de `save_sleep_night`, `save_workout` e `save_whatsapp_summary`. */
const savedPair = z.object({ taskId: text, artifactId: text, taskCreated: z.boolean(), artifactCreated: z.boolean() });

function parseJson(resultText: string): unknown {
  try {
    return JSON.parse(resultText);
  } catch {
    return undefined;
  }
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : [];
}

/**
 * Lê do resultado de uma ferramenta do app (e dos argumentos dela) as tarefas e os artefatos que ela criou, editou ou apagou. Uma
 * ferramenta de leitura, a que toca outra coisa (projeto, serie) ou um resultado fora do formato nao tocam nada: este
 * registro e so rastro, nunca motivo para a chamada falhar.
 */
export function touchedBy(tool: string, args: unknown, resultText: string): TouchedEntity[] {
  const params = (args ?? {}) as Record<string, unknown>;
  const result = parseJson(resultText) as Record<string, unknown> | undefined;
  if (!result || typeof result !== "object") return [];

  switch (tool) {
    case "create_task": {
      const id = text.safeParse(result.taskId);
      return id.success ? [entity("task", id.data, "create")] : [];
    }
    case "create_artifact": {
      const id = text.safeParse(result.artifactId);
      return id.success ? [entity("artifact", id.data, "create", stringsOf(params.taskIds).map((taskId) => ({ kind: "task", id: taskId })))] : [];
    }
    case "update_task": {
      const id = text.safeParse(params.taskId);
      return id.success ? [entity("task", id.data, "update")] : [];
    }
    case "update_artifact": {
      const id = text.safeParse(params.artifactId);
      return id.success ? [entity("artifact", id.data, "update")] : [];
    }
    case "delete_task":
    case "delete_artifact": {
      // O item que ja nao existia (`deleted: false`) nao foi tocado por esta chamada.
      const id = text.safeParse(result.id);
      return id.success && result.deleted === true ? [entity(tool === "delete_task" ? "task" : "artifact", id.data, "delete")] : [];
    }
    case "apply_changes": {
      const entries = Array.isArray(result.touched) ? result.touched : [];
      return entries.flatMap((entry) => {
        const parsed = touchedEntry.safeParse(entry);
        return parsed.success ? [parsed.data] : [];
      });
    }
    case "save_sleep_night":
    case "save_workout":
    case "save_whatsapp_summary": {
      const saved = savedPair.safeParse(result);
      if (!saved.success) return [];
      const { taskId, artifactId, taskCreated, artifactCreated } = saved.data;
      return [
        entity("task", taskId, taskCreated ? "create" : "update", [{ kind: "artifact", id: artifactId }]),
        entity("artifact", artifactId, artifactCreated ? "create" : "update", [{ kind: "task", id: taskId }]),
      ];
    }
    default:
      return [];
  }
}
