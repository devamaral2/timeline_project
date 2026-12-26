// Plugin do OpenCode: barra o comando que pularia a bateria de entrega (ADR 0088). O equivalente do Claude Code esta em
// .claude/hooks/block-destructive.sh. E protecao contra engano, nao sandbox: le so o texto do comando.
// Nao e um `deny` no opencode.json porque la vence a ultima regra que casa, e a permissao da sessao o liberaria.

const NO_VERIFY = /\bpush\b[^;&|\n]*\s["']?--no-veri/;
const OTHER_HOOKS = /\bgit\b[^;&|\n]*core\.hookspath(=|["']?\s+[^\s;&|\d>])/i;

export const skipsBattery = (command) => {
  const joined = command.replaceAll("\\\n", " ");
  return NO_VERIFY.test(joined) || OTHER_HOOKS.test(joined);
};

export default {
  id: "braid.bateria",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", (event) => {
      if (typeof event.input?.command === "string" && skipsBattery(event.input.command)) {
        throw new Error("BLOQUEADO: o push sem a conferencia da bateria cabe so ao dono do repo. Rode `pnpm gate` ate passar e repita o push normal.");
      }
    });
  },
};
