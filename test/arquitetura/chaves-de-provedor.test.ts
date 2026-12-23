import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * O ticket #487 (spec #434, 10/10) tira da instalacao toda chave de provedor de modelo e de servico externo: a credencial vem
 * da chave de cada pessoa no Vault (ADR 0067) e nunca do ambiente. Este teste segura que os nomes nao voltem ao produto (apps,
 * pacotes, manifestos, scripts e a configuracao da raiz) nem aos runbooks, e que o endereco versionado de um MCP externo
 * (o do ai-memory entre eles) nao traga credencial. Os testes que de proposito poem os nomes no ambiente, para provar que
 * nada os le, ficam fora: o teste e sobre o que o produto le.
 */
const repositorio = resolve(__dirname, "../..");

const REMOVIDOS = [
  "AGENT_LLM_PROVIDER",
  "AGENT_LLM_MODEL",
  "OPENROUTER_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "EXA_API_KEY",
  "FIRECRAWL_API_KEY",
  "FIRECRAWL_API_URL",
  "GITHUB_MCP_TOKEN",
  "AI_MEMORY_URL",
];

const AREAS = ["apps/", "packages/", "ops/", "scripts/"];
const RAIZES = [".env.example", "turbo.json", "package.json", "docker-compose.yml"];

/**
 * Onde um nome pode aparecer porque nao e desta instalacao. O Secret `ai-memory-env` e do servico ai-memory (a chave do LLM de
 * consolidacao dele), que roda ao lado do app e nao o alimenta. O vetor do sanitizador e um `.env` de mentira que ele precisa
 * mascarar: o nome faz parte do dado de teste.
 */
const DE_OUTRO_SERVICO: Readonly<Record<string, readonly string[]>> = {
  "ops/production/ai-memory.yaml": ["ANTHROPIC_API_KEY"],
  // O ensaio da rede cria esse mesmo Secret, com um valor de mentira, para subir o ai-memory no k3s descartavel.
  "ops/rehearsal/network.mjs": ["ANTHROPIC_API_KEY"],
  "packages/sanitizer/src/fixtures/ai-memory-vectors.json": ["OPENAI_API_KEY"],
  // O runbook do servico ai-memory e o do agente de PR (um secret do GitHub Actions) contam as chaves desses dois, nao as do app.
  "docs/runbook/ai-memory-vps.md": ["ANTHROPIC_API_KEY"],
  "docs/runbook/pr-agent.md": ["ANTHROPIC_API_KEY"],
};

/** Os runbooks que contam a volta de uma release anterior e o que o dono apaga do 1Password: so eles citam os nomes. */
const RUNBOOKS_QUE_CITAM: readonly string[] = ["docs/runbook/deploy-k3s.md"];

const foraDoEscopo = (arquivo: string): boolean =>
  arquivo === "test/arquitetura/chaves-de-provedor.test.ts" ||
  arquivo.endsWith(".md") ||
  /\.(test|spec|d)\.[cm]?[jt]sx?$/.test(arquivo) ||
  /\.test\.mjs$/.test(arquivo) ||
  /(^|\/)(testing|test)\//.test(arquivo) ||
  /(^|\/)(dist|node_modules|coverage|\.turbo|build)\//.test(arquivo);

const rastreados = (): string[] =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: repositorio, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0")
    .filter((arquivo) => arquivo !== "" && existsSync(resolve(repositorio, arquivo)));

const conteudo = (arquivo: string): string => readFileSync(resolve(repositorio, arquivo), "utf8");
const cita = (texto: string, nome: string): boolean => new RegExp(`\\b${nome}\\b`).test(texto);

describe("nenhuma chave de provedor ou de servico vem do ambiente da instalacao (#487)", () => {
  it("nenhum app, pacote, manifesto, script ou arquivo de configuracao da raiz le ou cita os nomes removidos", () => {
    const achados: string[] = [];
    const produto = rastreados().filter((arquivo) => RAIZES.includes(arquivo) || AREAS.some((area) => arquivo.startsWith(area)));
    for (const arquivo of produto.filter((item) => !foraDoEscopo(item))) {
      const texto = conteudo(arquivo);
      for (const nome of REMOVIDOS) {
        if (cita(texto, nome) && !DE_OUTRO_SERVICO[arquivo]?.includes(nome)) achados.push(`${arquivo}: ${nome}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it("so o runbook da volta de release cita os nomes, e os outros runbooks e a CONTEXT.md nao", () => {
    const achados: string[] = [];
    const documentos = rastreados().filter((arquivo) => arquivo.startsWith("docs/runbook/") || arquivo === "CONTEXT.md" || arquivo === "AGENTS.md");
    for (const arquivo of documentos.filter((item) => item.endsWith(".md") && !RUNBOOKS_QUE_CITAM.includes(item))) {
      const texto = conteudo(arquivo);
      for (const nome of REMOVIDOS) if (cita(texto, nome) && !DE_OUTRO_SERVICO[arquivo]?.includes(nome)) achados.push(`${arquivo}: ${nome}`);
    }
    expect(achados).toEqual([]);
    for (const runbook of RUNBOOKS_QUE_CITAM) expect(conteudo(runbook), runbook).toMatch(/Saem as chaves de provedor/);
  });

  it("o carregador, a lista em transicao e o turbo.json nao tem mais a transicao do #434", () => {
    expect(conteudo("scripts/onepassword/environments.mjs")).not.toMatch(/^\s*434:/m);
    const turbo = JSON.parse(conteudo("turbo.json")) as { globalEnv: string[] };
    expect(turbo.globalEnv.filter((nome) => /^(OPENROUTER|ANTHROPIC|OPENAI)_/.test(nome))).toEqual([]);
  });
});

/** Por que um endereco de MCP versionado nao pode ficar assim, ou `undefined` quando e so o endereco. */
function credencialNoEndereco(endereco: string): string | undefined {
  let url: URL;
  try {
    url = new URL(endereco);
  } catch {
    return `nao e uma URL: ${endereco.replace(/\$\{[A-Z_]+\}/g, "")}`;
  }
  if (url.username || url.password) return "usuario ou senha no endereco";
  for (const nome of url.searchParams.keys()) {
    if (/key|token|secret|auth|pass|credential|sig/i.test(nome)) return `parametro de credencial no endereco: ${nome}`;
  }
  if (/\$\{(?!VAULT_KEY\})/.test(endereco)) return "variavel de ambiente no endereco";
  return undefined;
}

describe("o endereco versionado de cada MCP externo, o do ai-memory entre eles, nao traz credencial (#487)", () => {
  type Servidor = { url: string; vaultKey?: string; headers?: Record<string, string> };
  const servidores = Object.entries((JSON.parse(conteudo("apps/worker/config/mcp.json")) as { mcpServers: Record<string, Servidor> }).mcpServers);

  it("o ai-memory esta na configuracao, com a chave da pessoa no Vault e so o endereco puro", () => {
    const memoria = servidores.find(([nome]) => nome === "ai-memory")?.[1];
    expect(memoria?.vaultKey).toBe("ai-memory");
    expect(memoria?.url).toBe("https://memory.braidapp.site/mcp");
  });

  it("nenhum endereco leva usuario, senha, token ou variavel, e a credencial de cada cabecalho e a chave da pessoa", () => {
    const problemas: string[] = [];
    for (const [nome, servidor] of servidores) {
      const doEndereco = credencialNoEndereco(servidor.url);
      if (doEndereco) problemas.push(`${nome}: ${doEndereco}`);
      for (const [cabecalho, valor] of Object.entries(servidor.headers ?? {})) {
        if (!/authorization|api-key|token/i.test(cabecalho)) continue;
        if (!servidor.vaultKey) problemas.push(`${nome}: ${cabecalho} sem chave no Vault`);
        if (!/^(Bearer )?\$\{VAULT_KEY\}$/.test(valor)) problemas.push(`${nome}: ${cabecalho} nao e a chave da pessoa`);
      }
    }
    expect(problemas).toEqual([]);
  });

  it("a regra pega a credencial no endereco e deixa passar o endereco puro", () => {
    expect(credencialNoEndereco("https://usuario:senha@memory.example/mcp")).toMatch(/usuario ou senha/);
    expect(credencialNoEndereco("https://memory.example/mcp?token=abc")).toMatch(/parametro de credencial/);
    expect(credencialNoEndereco("https://memory.example/mcp?api_key=abc")).toMatch(/parametro de credencial/);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: o endereco de teste traz de proposito uma variavel no formato `${NOME}`.
    expect(credencialNoEndereco("https://memory.example/${AI_MEMORY_URL}")).toMatch(/variavel de ambiente/);
    expect(credencialNoEndereco("https://memory.example/mcp")).toBeUndefined();
    expect(credencialNoEndereco("https://mcp.exa.ai/mcp?tools=web_search_advanced_exa,web_fetch_exa")).toBeUndefined();
  });
});
