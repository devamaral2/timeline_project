import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * O ticket #461 (spec #430, 8/8) fecha a lista de segredos por servico: o caminho antigo (o Environment unico, o carregador do
 * 1Password dentro das imagens, o Postgres, o dono da configuracao do agente) saiu. Este teste segura o que saiu de apps,
 * pacotes, manifestos, scripts e configuracao. A documentacao pode contar a historia, e os testes antigos podem citar o nome para
 * provar que ele nao vale mais.
 */
const repositorio = resolve(__dirname, "../..");

const AREAS = ["apps/", "packages/", "ops/", "scripts/", "test/supervisor/", ".github/"];
const RAIZES = [".env.example", "turbo.json", "package.json", "pnpm-workspace.yaml"];

const foraDoEscopo = (arquivo: string): boolean =>
  arquivo.startsWith("test/arquitetura/") ||
  arquivo.endsWith(".md") ||
  /\.(test|spec|d)\.[cm]?[jt]sx?$/.test(arquivo) ||
  /(^|\/)(testing|test|fixtures)\//.test(arquivo) ||
  /(^|\/)(dist|node_modules|coverage|\.turbo)\//.test(arquivo) ||
  arquivo === "pnpm-lock.yaml";

const rastreados = (): string[] =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: repositorio, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 })
    .split("\0")
    .filter((arquivo) => arquivo !== "" && existsSync(resolve(repositorio, arquivo)))
    .filter((arquivo) => RAIZES.includes(arquivo) || AREAS.some((area) => arquivo.startsWith(area)))
    .filter((arquivo) => !foraDoEscopo(arquivo));

const conteudo = (arquivo: string): string => readFileSync(resolve(repositorio, arquivo), "utf8");

interface Removido {
  nome: string;
  regra: RegExp;
  /** Os arquivos que ainda podem citar o nome, com a razao. */
  permitidos?: Record<string, string>;
}

const REMOVIDOS: Removido[] = [
  {
    nome: "o par de acesso sem prefixo (OP_SERVICE_ACCOUNT_TOKEN, OP_ENVIRONMENT_ID)",
    // `AUTH_OP_…`, `WORKER_OP_…` e os outros pares novos nao casam: o nome nao pode ter letra, numero ou `_` antes.
    regra: /(?<![A-Za-z0-9_])OP_(SERVICE_ACCOUNT_TOKEN|ENVIRONMENT_ID)\b/,
    permitidos: {
      "scripts/onepassword/access.mjs": "monta o nome de cada par com o prefixo do servico",
      "apps/agent-box/scripts/smoke-image.mjs": "prova que o ambiente dos processos do box nao tem o token",
      "scripts/secrets/env-setup.mjs": "entrega o token do braid_all ao `op`, que so o le com este nome",
    },
  },
  { nome: "o carregador dentro das imagens", regra: /onepassword-loader/ },
  { nome: "a lista em transicao", regra: /\bIN_TRANSITION\b/ },
  { nome: "o dono da configuracao do agente (hoje, o papel admin)", regra: /\bAGENT_CONFIG_OWNER_USER_ID\b/ },
  {
    nome: "as variaveis do Postgres",
    regra: /\bPOSTGRES_(USER|PASSWORD|DB|HOST_PORT)\b/,
    permitidos: { "scripts/worktree/teardown.sh": "derruba o volume de um Postgres do modelo antigo com valores descartaveis, nada do 1Password" },
  },
  {
    nome: "a URL do Postgres do app e do teste do auth",
    // `AUTH_DATABASE_URL` continua: so o comando avulso `copy-from-postgres` a le, da linha de comando, nunca do 1Password.
    regra: /(?<![A-Z_])DATABASE_URL\b|\bAUTH_TEST_DATABASE_URL\b|\bAUTH_DATABASE_MIGRATION_URL\b/,
  },
  { nome: "o arquivo do contrato de variaveis", regra: /\benv\.tmpl\b/ },
  {
    nome: "o escopo do carregador numa imagem ou manifesto de producao",
    regra: /\bONEPASSWORD_SCOPE\b/,
    permitidos: {},
  },
];

/** `ONEPASSWORD_SCOPE` ainda vale no computador do dono (o transcritor e o pipeline), nunca na producao. */
const PRODUCAO = (arquivo: string): boolean => arquivo.startsWith("ops/production/") || /^apps\/[^/]+\/Dockerfile$/.test(arquivo);

describe("o caminho antigo dos segredos saiu (#461)", () => {
  for (const removido of REMOVIDOS) {
    it(`${removido.nome} nao volta ao codigo, aos manifestos nem a configuracao`, () => {
      const achados: string[] = [];
      for (const arquivo of rastreados()) {
        if (removido.permitidos && arquivo in removido.permitidos) continue;
        if (removido.regra.test("ONEPASSWORD_SCOPE") && !PRODUCAO(arquivo)) continue;
        if (removido.regra.test(conteudo(arquivo))) achados.push(arquivo);
      }
      expect(achados).toEqual([]);
    });
  }

  it("a lista fechada nao tem mais o mecanismo de transicao", () => {
    const loader = conteudo("scripts/onepassword/loader.mjs");
    expect(loader).not.toMatch(/\bLEGACY\b|readServiceEnvironment|resolveEnvironmentWithClient/);
    expect(conteudo("scripts/onepassword/environments.mjs")).not.toMatch(/IN_TRANSITION|em transi[cç][aã]o/i);
  });

  it("os runbooks, o README e o guia nao mandam usar o carregador nem o dono da configuracao", () => {
    // `onepassword.md` e `troca-segredos-por-servico.md` descrevem o que o dono tira da VPS e do cluster: citam os nomes para isso.
    const DESCREVEM_A_SAIDA = new Set(["docs/runbook/onepassword.md", "docs/runbook/troca-segredos-por-servico.md"]);
    const arquivos = execFileSync("git", ["ls-files", "-z", "README.md", "AGENTS.md", "docs/runbook", "apps/transcriber"], {
      cwd: repositorio,
      encoding: "utf8",
    })
      .split("\0")
      .filter((arquivo) => /\.(md|service)$/.test(arquivo) && !DESCREVEM_A_SAIDA.has(arquivo));
    const achados = arquivos.filter((arquivo) =>
      /onepassword-loader|IN_TRANSITION|AGENT_CONFIG_OWNER_USER_ID|env\.tmpl/.test(conteudo(arquivo)),
    );
    expect(achados).toEqual([]);
  });

  it("os arquivos que podem citar um nome removido existem, ou a permissao e velha", () => {
    for (const removido of REMOVIDOS) {
      for (const arquivo of Object.keys(removido.permitidos ?? {})) {
        expect(existsSync(resolve(repositorio, arquivo)), arquivo).toBe(true);
        expect(removido.regra.test(conteudo(arquivo)), `${arquivo} ja nao cita o nome: tire a permissao`).toBe(true);
      }
    }
  });

  it("a regra pega o nome removido e deixa passar o que continua", () => {
    const [par, , , , , url] = REMOVIDOS;
    expect(par?.regra.test("OP_SERVICE_ACCOUNT_TOKEN")).toBe(true);
    expect(par?.regra.test("export OP_ENVIRONMENT_ID=x")).toBe(true);
    expect(par?.regra.test("AUTH_OP_SERVICE_ACCOUNT_TOKEN")).toBe(false);
    expect(par?.regra.test("WORKER_OP_ENVIRONMENT_ID")).toBe(false);
    expect(url?.regra.test("DATABASE_URL")).toBe(true);
    expect(url?.regra.test("AUTH_DATABASE_URL")).toBe(false);
    expect(url?.regra.test("AUTH_TEST_DATABASE_URL")).toBe(true);
  });
});
