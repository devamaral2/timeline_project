/** SO PARA TESTES: outro processo sobre o mesmo `agents.db`, que pede varias vagas gratis ao mesmo tempo. */
import { openUpToDateAgentsDatabase } from "../database";
import { AgentsStore } from "../agents-store";

export interface UsageChildCommand {
  path: string;
  userId: string;
  attempts: number;
  limit: number;
  prefix: string;
}

export type UsageChildReply = { type: "ready" } | { type: "done"; reserved: number; refused: number; errors: string[] };

const reply = (message: UsageChildReply) => process.send?.(message);

process.on("message", (command: UsageChildCommand) => {
  void (async () => {
    const store = new AgentsStore(openUpToDateAgentsDatabase(command.path));
    const results = await Promise.allSettled(
      Array.from({ length: command.attempts }, (_, index) =>
        store.enqueueRun({
          userId: command.userId,
          kind: "chat-turn",
          dedupeKey: `${command.prefix}-${index}`,
          usage: { credential: "free", provider: "openrouter", model: "m", limit: command.limit },
        }),
      ),
    );
    store.database.close();
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    const refused = failures.filter((failure) => (failure.reason as Error).name === "FreeLimitReachedError");
    reply({
      type: "done",
      reserved: results.length - failures.length,
      refused: refused.length,
      errors: failures.filter((failure) => !refused.includes(failure)).map((failure) => String(failure.reason)),
    });
  })();
});
reply({ type: "ready" });
