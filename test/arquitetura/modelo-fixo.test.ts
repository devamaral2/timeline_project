import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * O modelo de cada chamada em nome de alguem e o da pessoa (spec #434, ticket #480): nenhum nome de modelo fica fixo no
 * codigo fora do catalogo e dos testes, e nem o worker nem a API escolhem um modelo pelo ambiente.
 */
const repositorio = resolve(__dirname, "../..");

/** Onde os nomes de modelo moram. */
const CATALOGO = ["packages/agents/src/model-catalog.ts", "packages/agents/src/offered-providers.ts"];

/** Os nomes fora do catalogo que valem, cada um com o motivo. Um nome novo aqui precisa de um motivo desse peso. */
const PERMITIDOS: Record<string, readonly string[]> = {
  // O modelo barato do roteador e da conferencia de conteudo, que correm com a chave do app (#432, #481), e o dele com visao, que
  // confere as imagens e capturas de tela (ADR 0062).
  "apps/worker/src/agents/free-model/free-model.ts": ["~deepseek/deepseek-flash-latest", "deepseek/deepseek-v4.1-flash-1214"],
  // Nao e um modelo: e o nome que o pi da ao jeito de ligar o raciocinio pelo molde da conversa.
  "packages/agents/src/machine-model.ts": ["qwen-chat-template"],
};

const FAMILIAS = "claude-(?:opus|sonnet|haiku|fable|[0-9])|gpt-(?:[0-9]|oss)|gemini-[0-9]|llama-?[0-9]|deepseek|qwen|grok-[0-9]|mistral|ministral|kimi|o[134]-";
/** O nome entre aspas, com ou sem o prefixo do provedor (`openai/gpt-oss-120b`, `~deepseek/...`). */
const NOME_DE_MODELO = new RegExp(`["'\`](~?(?:[a-z0-9_-]+/)?(?:${FAMILIAS})[^"'\`\\s]*)["'\`]`, "gi");

/** Um comentario cita nomes de exemplo, e nao chama modelo nenhum. */
const semComentarios = (codigo: string) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const nomesDe = (codigo: string) => [...semComentarios(codigo).matchAll(NOME_DE_MODELO)].map((achado) => achado[1] as string);

const codigo = () =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "apps/*/src/*", "packages/*/src/*"], {
    cwd: repositorio,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  })
    .split("\0")
    .filter((arquivo) => /\.tsx?$/.test(arquivo))
    .filter((arquivo) => !/\.test\.|(^|\/)(test|testing)\/|(^|[/-])testing\.ts$/.test(arquivo))
    .filter((arquivo) => !CATALOGO.includes(arquivo) && existsSync(resolve(repositorio, arquivo)));

const ler = (arquivo: string) => readFileSync(resolve(repositorio, arquivo), "utf8");

describe("o modelo e o da pessoa", () => {
  it("a regra pega o nome fixo e deixa o comentario", () => {
    expect(nomesDe('const FORMAT = { provider: "anthropic", model: "claude-haiku-5-5" };')).toEqual(["claude-haiku-5-5"]);
    expect(nomesDe("resolve('openai/gpt-oss-120b') ?? `~deepseek/deepseek-flash-latest`")).toHaveLength(2);
    expect(nomesDe('/** `"gpt-6.2-sol"` */\n// "claude-opus-5-5"\nconst comando = "whisper-cli";')).toEqual([]);
  });

  it("nao ha nome de modelo fixo fora do catalogo e dos testes", () => {
    const achados = codigo().flatMap((arquivo) =>
      nomesDe(ler(arquivo))
        .filter((nome) => !PERMITIDOS[arquivo]?.includes(nome))
        .map((nome) => `${arquivo}: ${nome}`),
    );

    expect(achados.join("\n")).toBe("");
  });

  it("o worker e a API nao escolhem modelo pelo ambiente", () => {
    const achados = codigo()
      .filter((arquivo) => /^apps\/(worker|api)\//.test(arquivo))
      .filter((arquivo) => /\bAGENT_LLM_(PROVIDER|MODEL)\b|\bagentLlm(Provider|Model)\b|\bresolveBuiltinModel\b/.test(semComentarios(ler(arquivo))));

    expect(achados.join("\n")).toBe("");
  });
});
