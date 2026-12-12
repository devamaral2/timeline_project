import type { TurnContext } from "./destination";

/** Escolhe o nome do destino do turno. Pode gravar `routing.decision` e passos pelo `ctx`. */
export type ResolveDestination = (ctx: TurnContext) => Promise<string> | string;

/**
 * A escolha padrao, sem roteadora: a rota `model` do payload vai ao destino `model` e a de passos ao `agent`. Dono: S09,
 * que a troca pela decisao da roteadora (`decideRoute`) e grava `routing.decision`.
 */
export const defaultResolveDestination: ResolveDestination = (ctx) => (ctx.turn.route === "model" ? "model" : "agent");
