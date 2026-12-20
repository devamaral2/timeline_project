import { createBonsaiCompletion } from "../chat-turn/bonsai/bonsai-client";
import { createBonsaiInjectionGuard, type InjectionGuard } from "./guard";
import { injectionGuardMode } from "./mode";

/** O sanitizador que o ambiente pede (`AGENT_INJECTION_GUARD`, `BONSAI_URL`), ou nenhum. */
export function injectionGuardFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): InjectionGuard | undefined {
  return injectionGuardMode(env) === "on" ? createBonsaiInjectionGuard({ complete: createBonsaiCompletion() }) : undefined;
}
