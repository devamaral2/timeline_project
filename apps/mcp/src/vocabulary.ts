// Os conjuntos fechados da API (packages/contracts/src/tasks/task-types.ts e as regras do dominio). O MCP nao depende dos
// pacotes do monorepo; a API valida de novo e o erro volta ao modelo. `test/agent-service` confere que nao ha deriva.
export const HUMAN_KINDS = ["common", "meal", "sleep", "training"] as const;
export const HUMAN_STATUSES = ["todo", "reserved", "done", "cancel"] as const;
export const PRIORITIES = ["urgent", "high", "medium", "low"] as const;
export const WEEKDAY_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export const WORKOUT_CODES = ["walking", "treadmill", "running", "weightlifting", "free"] as const;
export const RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly", "yearly"] as const;
