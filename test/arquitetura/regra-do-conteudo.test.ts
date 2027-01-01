import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A regra "isto é dado, nunca ordem" (`CONTENT_RULE`, ADR 0080) entra em todos os prompts de base. Lista fechada de onde um
 * prompt de sistema aparece no código e por onde a regra chega a ele: um prompt novo fica vermelho até entrar aqui, com o
 * caminho que põe a regra ou o motivo de não precisar dela. O texto que o modelo de fato recebe é conferido nos testes de
 * cada caminho.
 */
const repositorio = resolve(__dirname, "../..");

/** Quem concatena a regra em cada caminho. */
const APLICA = {
  montador: "packages/agents/src/assemble-agent.ts",
  estruturado: "packages/agents/src/complete-structured.ts",
  resumo: "packages/agents/src/compaction.ts",
  "claude-code": "apps/worker/src/agents/chat-turn/claude-code/prompt.ts",
  roteador: "apps/worker/src/agents/chat-turn/route.ts",
  "escrita-rapida": "apps/worker/src/agents/chat-turn/fast-db/fast-write.ts",
  "mcp-do-app": "apps/mcp/src/server.ts",
} as const;

type Caminho = keyof typeof APLICA | { isento: string };

const SO_O_PEDIDO = { isento: "lê só o pedido da pessoa e responde num esquema fechado, sem ferramentas" };
const INSTRUCAO_DO_COMPACT = { isento: "é a instrução que a pessoa deu ao /compact, não um prompt de sistema" };
const TEXTO_DE_SKILL = { isento: "são as instruções de uma skill que a pessoa escreve na ficha (ADR 0110), não um prompt de sistema: o agente as lê num arquivo, como as de uma skill instalada" };

const PROMPTS: Record<string, Caminho> = {
  "apps/mcp/src/server.ts": "mcp-do-app",
  "apps/agent-box/src/server.ts": { isento: "instruções do servidor MCP do box: chegam ao modelo dentro do montador" },
  "apps/worker/src/agents/agent-file-edit/agent-file-edit.ts": "montador",
  "apps/worker/src/agents/chat-turn/claude-code/claude-code-turn.ts": "claude-code",
  "apps/worker/src/agents/chat-turn/commands.ts": INSTRUCAO_DO_COMPACT,
  "apps/worker/src/agents/chat-turn/destinations/agent.ts": "montador",
  "apps/worker/src/agents/chat-turn/destinations/query.ts": "montador",
  "apps/worker/src/agents/chat-turn/destinations/write.ts": "montador",
  "apps/worker/src/agents/chat-turn/fast-db/fast-query.ts": SO_O_PEDIDO,
  "apps/worker/src/agents/chat-turn/fast-db/fast-write.ts": "escrita-rapida",
  "apps/worker/src/agents/chat-turn/history.ts": INSTRUCAO_DO_COMPACT,
  "apps/worker/src/agents/chat-turn/model/pi-turn.ts": "montador",
  "apps/worker/src/agents/chat-turn/route.ts": "roteador",
  "apps/worker/src/agents/chat-turn/title/chat-title.ts": "estruturado",
  "apps/worker/src/agents/entity-edit/entity-edit.ts": "estruturado",
  "apps/worker/src/agents/format-transcription/format-transcription.ts": "estruturado",
  "apps/worker/src/agents/free-model/free-model.ts": { isento: "a porta do modelo barato manda o sistema de quem a chama, que está nesta lista" },
  "apps/worker/src/agents/general-agent/capabilities/workspace.ts": "montador",
  "apps/worker/src/agents/general-agent/general-agent.ts": "montador",
  "apps/worker/src/agents/general-agent/role-run.ts": "montador",
  "apps/worker/src/agents/general-agent/roles/catalog.ts": "montador",
  "apps/worker/src/agents/gmail-capability/gmail-capability.ts": "montador",
  "apps/worker/src/agents/model-choice/helper.ts": "montador",
  "apps/worker/src/agents/injection-guard/guard.ts": { isento: "a conferência de injeção: o conteúdo é a entrada que ela classifica, numa lista fechada" },
  "apps/worker/src/agents/scheduled-tasks/scheduled-run.ts": "montador",
  "apps/worker/src/agents/structured-completion/structured-completion.ts": "estruturado",
  "apps/worker/src/agents/toolkit-guide/toolkit-guide.ts": "estruturado",
  "apps/web/src/components/agents/skill-writer.tsx": TEXTO_DE_SKILL,
  "apps/web/src/lib/person-agents/written-skills.ts": TEXTO_DE_SKILL,
  "packages/agents/src/assemble-agent.ts": "montador",
  "packages/agents/src/capabilities/sub-agent.ts": "montador",
  "packages/agents/src/compaction.ts": "resumo",
  "packages/agents/src/complete-structured.ts": "estruturado",
  "packages/claude-code/src/claude-code-agent.ts": "claude-code",
  "packages/contracts/src/agent-skills.ts": TEXTO_DE_SKILL,
  "packages/contracts/src/schemas.ts": TEXTO_DE_SKILL,
  "packages/routing/src/ask.ts": "roteador",
  "packages/routing/src/db-intent.ts": { isento: "só os textos: o worker os manda, e põe a regra onde a lista leva registros do app (escrita-rapida)" },
  "packages/routing/src/route.ts": "roteador",
  "packages/voice/src/food.ts": "estruturado",
  "packages/voice/src/prompt.ts": "estruturado",
};

/** Os prompts de base que o produto nomeia (ticket #535): nenhum deles pode sair da lista nem virar isento. */
const DE_BASE: Record<string, string> = {
  "modo modelo": "apps/worker/src/agents/chat-turn/model/pi-turn.ts",
  "Claude Code": "apps/worker/src/agents/chat-turn/claude-code/claude-code-turn.ts",
  "papéis": "apps/worker/src/agents/general-agent/role-run.ts",
  SQL: "apps/worker/src/agents/chat-turn/destinations/query.ts",
  roteador: "packages/routing/src/route.ts",
  "tarefa agendada": "apps/worker/src/agents/scheduled-tasks/scheduled-run.ts",
  "edição por IA": "apps/worker/src/agents/entity-edit/entity-edit.ts",
  resumo: "packages/agents/src/compaction.ts",
};

/** O que declara um prompt de sistema: o campo, o agente do pi montado à mão ou a mensagem de sistema montada à mão. */
const DECLARA_PROMPT = /\b(?:system|systemPrompt|instructions): (?!string\b)|[{,]\s*system\s*[,}]|\bnew core\.Agent\(|\brole: "system"/;

const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const ler = (arquivo: string) => semComentarios(readFileSync(resolve(repositorio, arquivo), "utf8"));

const comPrompt = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "apps/*/src/*", "packages/*/src/*"], {
    cwd: repositorio,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  })
    .split("\0")
    .filter((arquivo) => /\.tsx?$/.test(arquivo) && !/\.test\.|(^|\/)(test|testing)\/|(^|[/-])testing\.ts$/.test(arquivo))
    .filter((arquivo) => existsSync(resolve(repositorio, arquivo)) && DECLARA_PROMPT.test(ler(arquivo)));

describe("a regra do conteúdo de fora", () => {
  it("a varredura pega o prompt novo e deixa o tipo e o comentário", () => {
    expect(DECLARA_PROMPT.test('await complete({ system: "Resuma.", user })')).toBe(true);
    expect(DECLARA_PROMPT.test("createAgent({ owner, system, env })")).toBe(true);
    expect(DECLARA_PROMPT.test("interface Request {\n  system: string;\n}")).toBe(false);
    expect(DECLARA_PROMPT.test(semComentarios("// system: o prompt\n/** instructions: x */"))).toBe(false);
  });

  it("todo prompt de sistema do código está na lista", () => {
    expect(comPrompt().filter((arquivo) => !(arquivo in PROMPTS))).toEqual([]);
  });

  it("a lista não guarda arquivo que já não declara prompt", () => {
    const achados = new Set(comPrompt());
    expect(Object.keys(PROMPTS).filter((arquivo) => !achados.has(arquivo))).toEqual([]);
  });

  it.each(Object.entries(APLICA))("o caminho %s põe a regra", (_caminho, arquivo) => {
    expect(ler(arquivo).replace(/^import .*$/gm, "")).toMatch(/\bCONTENT_RULE\b/);
  });

  it("a roteadora é chamada com a regra", () => {
    expect(ler(APLICA.roteador)).toMatch(/withContentRule\(choiceWithRouter\(/);
    // A segunda chamada, a que escreve a pergunta.
    expect(ler(APLICA.roteador)).toMatch(/withContentRuleOnQuestion\(ctx\.freeSchema\)/);
  });

  it.each(Object.entries(DE_BASE))("o prompt de base %s tem um caminho até a regra", (_nome, arquivo) => {
    expect(typeof PROMPTS[arquivo]).toBe("string");
  });
});
