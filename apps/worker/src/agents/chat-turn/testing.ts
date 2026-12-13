import type { Destination } from "./destination";
import type { ResolveDestination } from "./route";

/**
 * SO PARA TESTES: um destino que exercita o contrato inteiro sem modelo (fase, passo, progresso, historico) e devolve o
 * texto pedido. Nunca entra em `DEFAULT_DESTINATIONS`; os testes o registram com `destinations` e `resolveEcho`.
 */
export const echoDestination: Destination = {
  name: "echo",
  async run(ctx) {
    await ctx.setPhase("echo");
    const history = await ctx.history();
    await ctx.updates.withStep({ id: "echo", agent: "echo", label: "Echo" }, async () => {
      await ctx.updates.write("progress", { text: "echoing" });
    });
    return { text: `echo[${history.length}]: ${ctx.turn.text}` };
  },
};

export const resolveEcho: ResolveDestination = () => "echo";
