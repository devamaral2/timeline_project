import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codigoDe, violacoes } from "./fronteiras";

const repositorio = resolve(__dirname, "../..");

describe("fronteiras do monorepo", () => {
  it("nenhum pacote ou app atravessa uma fronteira", () => {
    // Le o monorepo inteiro: sozinho leva segundos, e com a maquina cheia passa do prazo padrao.
    expect(violacoes(repositorio)).toEqual([]);
  }, 120_000);

  it("so o worker importa a entrada de abrir do vault, em qualquer app ou pacote que venha a existir", () => {
    const areas = ["apps", "packages"].flatMap((raizDe) => readdirSync(join(repositorio, raizDe)).map((nome) => `${raizDe}/${nome}`));
    const abre = /["'`](@repo\/vault\/open|[^"'`]*vault\/src\/open)(\.[cm]?[jt]s)?["'`]/;
    const quemImporta = areas
      .filter((area) => area !== "packages/vault")
      .filter((area) => codigoDe(repositorio, area).some((arquivo) => abre.test(readFileSync(join(repositorio, arquivo), "utf8"))));

    expect(quemImporta).toEqual(["apps/worker"]);
  });

  it("le o codigo que ja existe: um caminho errado nao passa calado", () => {
    expect(codigoDe(repositorio, "apps/api").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/contracts").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/agents").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/routing").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/voice").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/sanitizer").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/claude-code").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/agent-files").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/connections").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/vault").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "packages/generative-ui").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "apps/worker").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "apps/agent-box").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "apps/worker/src/agents").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "apps/worker/src/domain").length).toBeGreaterThan(0);
    expect(codigoDe(repositorio, "apps/worker/src/runtime").length).toBeGreaterThan(0);
  });
});

/** Os pacotes que ainda nao existem so provam alguma coisa numa arvore de mentira. */
describe("regras de fronteira", () => {
  let raiz: string;

  beforeEach(() => {
    raiz = mkdtempSync(join(tmpdir(), "fronteiras-"));
  });
  afterEach(() => rmSync(raiz, { recursive: true, force: true }));

  const escrever = (caminho: string, conteudo: string) => {
    mkdirSync(dirname(join(raiz, caminho)), { recursive: true });
    writeFileSync(join(raiz, caminho), conteudo);
  };
  const atravessadas = () => violacoes(raiz).map((violacao) => `${violacao.arquivo} -> ${violacao.alvo}`);

  it("aceita uma arvore sem os pacotes", () => {
    expect(violacoes(raiz)).toEqual([]);
  });

  it.each([
    ["packages/domain", "@repo/agents"],
    ["packages/domain", "@repo/api"],
    ["packages/domain", "@repo/worker"],
    ["packages/agents", "@repo/domain"],
    ["apps/api", "@repo/worker"],
    ["apps/worker", "@repo/api"],
    ["apps/worker", "@repo/agent-box"],
    ["packages/agents", "@repo/agent-box"],
  ])("%s nao importa %s", (area, proibido) => {
    escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);
    escrever(`${area}/src/b.ts`, `import type { X } from "${proibido}/sub/caminho";`);

    expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`, `${area}/src/b.ts -> ${proibido}/sub/caminho`]);
  });

  it("packages/generative-ui importa do repositorio so os contratos e as datas", () => {
    escrever("packages/generative-ui/src/a.ts", `import { a } from "@repo/contracts"; import { b } from "@repo/timeline"; import { c } from "@repo/theme"; import { d } from "@repo/sanitizer";`);

    expect(atravessadas()).toEqual(["packages/generative-ui/src/a.ts -> @repo/theme", "packages/generative-ui/src/a.ts -> @repo/sanitizer"]);
  });

  it.each([
    ["packages/agents", "@repo/contracts", "src/a.ts"],
    ["packages/agents", "@repo/contracts/schemas", "src/a.ts"],
    ["packages/agents", "@repo/api", "src/a.ts"],
    ["packages/agents", "@repo/worker", "src/a.ts"],
    ["apps/api", "@earendil-works/pi-ai", "src/a.ts"],
    ["apps/api", "@earendil-works/pi-agent-core", "src/a.ts"],
    ["packages/domain", "@earendil-works/pi-ai", "src/a.ts"],
  ])("%s nao importa %s", (area, proibido, arquivo) => {
    escrever(`${area}/${arquivo}`, `import { x } from "${proibido}";`);

    expect(atravessadas()).toEqual([`${area}/${arquivo} -> ${proibido}`]);
  });

  it.each([
    ["apps/worker/src/domain/sweep/a.ts", `import { x } from "../../agents/agent-jobs/agent-jobs";`, "../../agents/agent-jobs/agent-jobs"],
    ["apps/worker/src/domain/sweep/a.ts", `import { AgentWorker } from "@repo/agents";`, "@repo/agents"],
    ["apps/worker/src/domain/sweep/a.ts", `import { AgentsStore } from "@repo/agents/store";`, "@repo/agents/store"],
    ["apps/worker/src/domain/sweep/a.ts", `const pi = import("@earendil-works/pi-ai");`, "@earendil-works/pi-ai"],
    ["apps/worker/src/agents/jobs/a.ts", `import { x } from "../../domain/sweep/sweep";`, "../../domain/sweep/sweep"],
    ["apps/worker/src/runtime/a.ts", `import { x } from "../agents";`, "../agents"],
    ["apps/worker/src/runtime/a.ts", `import { x } from "../domain/index";`, "../domain/index"],
  ])("no worker, %s nao atravessa os contextos (%s)", (arquivo, codigo, alvo) => {
    escrever(arquivo, codigo);

    expect(atravessadas()).toEqual([`${arquivo} -> ${alvo}`]);
  });

  it("no worker, os contextos podem usar o runtime compartilhado, o dominio e (os agentes) o pi", () => {
    escrever("apps/worker/src/agents/jobs/a.ts", `import { x } from "../../runtime/worker-runtime";\nimport { AgentWorker } from "@repo/agents";\nimport { d } from "@repo/domain";`);
    escrever("apps/worker/src/domain/sweep/a.ts", `import { x } from "../../runtime/worker-runtime";\nimport { d } from "@repo/domain/persistence";\nimport { l } from "@repo/runtime";`);
    escrever("apps/worker/src/main.ts", `import { a } from "./agents";\nimport { d } from "./domain";`);

    expect(violacoes(raiz)).toEqual([]);
  });

  it("os agentes ficam fora do dominio mesmo pelo caminho relativo ou declarado no package.json", () => {
    escrever("packages/agents/src/a.ts", `import { x } from "../../contracts/src/index";`);
    escrever("packages/agents/package.json", JSON.stringify({ dependencies: { "@repo/domain": "workspace:*" } }));

    expect(atravessadas()).toEqual([
      "packages/agents/package.json -> @repo/domain",
      "packages/agents/src/a.ts -> ../../contracts/src/index",
    ]);
  });

  it("os agentes podem usar o pi, o sqlite compartilhado e o proprio store", () => {
    escrever("packages/agents/src/a.ts", `import { Agent } from "@earendil-works/pi-agent-core";\nimport { db } from "@repo/sqlite";\nimport "./store";`);
    escrever("packages/agents/package.json", JSON.stringify({ dependencies: { "@earendil-works/pi-ai": "1.9.1", "@repo/sqlite": "workspace:*" } }));

    expect(violacoes(raiz)).toEqual([]);
  });

  describe.each(["packages/routing", "packages/voice"])("%s (sem banco, sem dominio, sem agentes, sem pi)", (area) => {
    it.each([
      "@repo/domain",
      "@repo/domain/persistence",
      "@repo/agents",
      "@repo/agents/store",
      "@repo/sqlite",
      "node:sqlite",
      "better-sqlite3",
      "@earendil-works/pi-ai",
      "@earendil-works/pi-agent-core",
      "@repo/api",
      "@repo/worker",
    ])("nao importa %s", (proibido) => {
      escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`]);
    });

    it.each(["domain", "agents", "sqlite"])("nao importa o pacote irmao %s pelo caminho relativo", (irmao) => {
      escrever(`${area}/src/a.ts`, `export * from "../../${irmao}/src/index";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ../../${irmao}/src/index`]);
    });

    it("recusa a dependencia declarada no package.json, mesmo sem import", () => {
      escrever(
        `${area}/package.json`,
        JSON.stringify({ dependencies: { "@repo/agents": "workspace:*" }, devDependencies: { "@repo/sqlite": "workspace:*" } }),
      );

      expect(atravessadas()).toEqual([`${area}/package.json -> @repo/agents`, `${area}/package.json -> @repo/sqlite`]);
    });

    it("aceita o que e puro: o proprio codigo, o zod, o node que nao e banco e o contrato", () => {
      escrever(`${area}/src/a.ts`, `import { z } from "zod";\nimport { randomUUID } from "node:crypto";\nimport type { C } from "@repo/contracts";\nimport "./b";`);

      expect(violacoes(raiz)).toEqual([]);
    });
  });

  describe("packages/sanitizer (so padroes sobre texto, #446)", () => {
    it.each([
      "@repo/domain",
      "@repo/agents",
      "@repo/agents/store",
      "@repo/contracts",
      "@repo/sqlite",
      "@repo/routing",
      "@repo/worker",
      "node:fs",
      "node:https",
      "http",
      "better-sqlite3",
      "@earendil-works/pi-ai",
      "@anthropic-ai/sdk",
      "openai",
    ])("nao importa %s", (proibido) => {
      escrever("packages/sanitizer/src/a.ts", `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`packages/sanitizer/src/a.ts -> ${proibido}`]);
    });

    it("importa o proprio codigo, e os testes dele leem arquivos", () => {
      escrever("packages/sanitizer/src/a.ts", `import "./b";`);
      escrever("packages/sanitizer/src/a.test.ts", `import { readFileSync } from "node:fs";`);

      expect(violacoes(raiz)).toEqual([]);
    });
  });

  describe("packages/claude-code (so o Agent SDK, os contratos e o runtime)", () => {
    const area = "packages/claude-code";

    it.each([
      "@repo/domain",
      "@repo/domain/persistence",
      "@repo/agents",
      "@repo/agents/store",
      "@repo/sqlite",
      "@repo/routing",
      "@repo/voice",
      "node:sqlite",
      "better-sqlite3",
      "@earendil-works/pi-ai",
      "@repo/api",
      "@repo/worker",
    ])("nao importa %s", (proibido) => {
      escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`]);
    });

    it.each(["../../../apps/api/src/config/env", "../../domain/src/index", "../../agents/src/index"])(
      "nao importa %s pelo caminho relativo",
      (caminho) => {
        escrever(`${area}/src/a.ts`, `export * from "${caminho}";`);

        expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${caminho}`]);
      },
    );

    it("recusa a dependencia declarada no package.json, mesmo sem import", () => {
      escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@repo/domain": "workspace:*", "@repo/agents": "workspace:*" } }));

      expect(atravessadas()).toEqual([`${area}/package.json -> @repo/domain`, `${area}/package.json -> @repo/agents`]);
    });

    it("aceita o que e dele: o Agent SDK, o contrato, o runtime e o node", () => {
      escrever(
        `${area}/src/a.ts`,
        `import { query } from "@anthropic-ai/claude-agent-sdk";\nimport type { C } from "@repo/contracts";\nimport { Logger } from "@repo/runtime";\nimport { randomUUID } from "node:crypto";\nimport "./b";`,
      );
      escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@anthropic-ai/claude-agent-sdk": "^0.3.337", "@repo/contracts": "workspace:*", "@repo/runtime": "workspace:*" } }));

      expect(violacoes(raiz)).toEqual([]);
    });
  });

  it.each([
    ["packages/domain", "@repo/claude-code"],
    ["packages/agents", "@repo/claude-code"],
  ])("%s nao importa %s", (area, proibido) => {
    escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);

    expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`]);
  });

  it("a API e o worker usam o Claude Code da assinatura", () => {
    escrever("apps/api/src/a.ts", `import { claudeCodeProbe } from "@repo/claude-code";`);
    escrever("apps/worker/src/a.ts", `import { ClaudeCodeAgent } from "@repo/claude-code";`);
    escrever("apps/api/package.json", JSON.stringify({ dependencies: { "@repo/claude-code": "workspace:*" } }));
    escrever("apps/worker/package.json", JSON.stringify({ dependencies: { "@repo/claude-code": "workspace:*" } }));

    expect(violacoes(raiz)).toEqual([]);
  });

  describe("apps/agent-box (so executa ferramentas: nada de @repo/agents, do dominio, do pi nem de outro app)", () => {
    const area = "apps/agent-box";

    it.each([
      "@repo/agents",
      "@repo/agents/store",
      "@repo/agents/store/testing",
      "@repo/agents/testing",
      "@repo/agents/catalog",
      "@repo/agents/runtime",
      "@repo/agents/runtime/testing",
      "@earendil-works/pi-ai",
      "@earendil-works/pi-agent-core",
      "@earendil-works/pi-codemode",
      "@repo/domain",
      "@repo/domain/persistence",
      "@repo/sqlite",
      "node:sqlite",
      "better-sqlite3",
      "@repo/api",
      "@repo/worker",
      "@repo/mcp",
    ])("nao importa %s", (proibido) => {
      escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`]);
    });

    it.each([
      "../../worker/src/agents/index",
      "../../api/src/main",
      "../../mcp/src/main",
      "../../../packages/domain/src/index",
      "../../../packages/sqlite/src/index",
      "../../../packages/agents/src/store",
    ])("nao importa %s pelo caminho relativo", (caminho) => {
      escrever(`${area}/src/a.ts`, `export * from "${caminho}";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${caminho}`]);
    });

    it("recusa a dependencia declarada no package.json, mesmo sem import", () => {
      escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@repo/agents": "workspace:*", "@repo/domain": "workspace:*" } }));

      expect(atravessadas()).toEqual([`${area}/package.json -> @repo/agents`, `${area}/package.json -> @repo/domain`]);
    });

    it("aceita o que e dele: o SDK do MCP, o token por execucao de @repo/runtime, o zod e o node", () => {
      escrever(
        `${area}/src/a.ts`,
        `import { Server } from "@modelcontextprotocol/sdk/server/index.js";\nimport { verifyAuthRunToken } from "@repo/runtime/auth-run-token";\nimport { z } from "zod";\nimport { createServer } from "node:http";\nimport "./b";`,
      );
      escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@modelcontextprotocol/sdk": "^1.32.2", "@repo/runtime": "workspace:*", zod: "4.6.7" } }));

      expect(violacoes(raiz)).toEqual([]);
    });

    it("o worker e o box (os testes de costura) falam por HTTP e MCP, nao pelo codigo um do outro", () => {
      escrever("apps/worker/src/a.ts", `import { x } from "../../agent-box/src/server";`);
      escrever("apps/worker/src/agents/general-agent/a.ts", `import { y } from "../../../../agent-box/src/workspace/bash";`);

      expect(atravessadas()).toEqual([
        "apps/worker/src/a.ts -> ../../agent-box/src/server",
        "apps/worker/src/agents/general-agent/a.ts -> ../../../../agent-box/src/workspace/bash",
      ]);
    });
  });

  describe("packages/connections (so @repo/contracts e @composio/core)", () => {
    const area = "packages/connections";

    it.each([
      "@repo/domain",
      "@repo/domain/persistence",
      "@repo/agents",
      "@repo/agents/store",
      "@repo/sqlite",
      "@repo/routing",
      "@repo/voice",
      "@repo/claude-code",
      "@repo/agent-files",
      "@repo/runtime",
      "node:sqlite",
      "better-sqlite3",
      "sqlite3",
      "@earendil-works/pi-ai",
      "@repo/api",
      "@repo/worker",
    ])("nao importa %s", (proibido) => {
      escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`]);
    });

    it.each(["../../../apps/api/src/config/env", "../../domain/src/index", "../../agents/src/index", "../../sqlite/src/index"])(
      "nao importa %s pelo caminho relativo",
      (caminho) => {
        escrever(`${area}/src/a.ts`, `export * from "${caminho}";`);

        expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${caminho}`]);
      },
    );

    it("recusa a dependencia declarada no package.json, mesmo sem import", () => {
      escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@repo/domain": "workspace:*", "@repo/agents": "workspace:*", "@repo/sqlite": "workspace:*" } }));

      expect(atravessadas()).toEqual([
        `${area}/package.json -> @repo/domain`,
        `${area}/package.json -> @repo/agents`,
        `${area}/package.json -> @repo/sqlite`,
      ]);
    });

    it("aceita o que e dele: @repo/contracts e @composio/core", () => {
      escrever(
        `${area}/src/a.ts`,
        `import type { Composio } from "@composio/core";\nimport type { ComposioToolkitDto } from "@repo/contracts";\nimport "./b";`,
      );
      escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@composio/core": "0.35.0", "@repo/contracts": "workspace:*" } }));

      expect(violacoes(raiz)).toEqual([]);
    });
  });

  it.each([
    ["packages/domain", "@repo/connections"],
    ["packages/agents", "@repo/connections"],
  ])("%s nao importa %s", (area, proibido) => {
    escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);
    escrever(`${area}/src/b.ts`, `import { y } from "../../connections/src/index";`);

    expect(atravessadas()).toEqual([
      `${area}/src/a.ts -> ${proibido}`,
      `${area}/src/b.ts -> ../../connections/src/index`,
    ]);
  });

  it.each([
    ["apps/api", "src/a.ts"],
    ["apps/worker", "src/a.ts"],
    ["packages/domain", "src/a.ts"],
    ["packages/agents", "src/a.ts"],
  ])("%s nao importa @composio/core direto nem declara no package.json", (area, arquivo) => {
    escrever(`${area}/${arquivo}`, `import { Composio } from "@composio/core";`);
    escrever(`${area}/package.json`, JSON.stringify({ dependencies: { "@composio/core": "0.35.0" } }));

    expect(atravessadas()).toEqual([
      `${area}/package.json -> @composio/core`,
      `${area}/${arquivo} -> @composio/core`,
    ]);
  });

  it("a API e o worker usam @repo/connections", () => {
    escrever("apps/api/src/a.ts", `import { ComposioConnectionsGateway } from "@repo/connections";`);
    escrever("apps/worker/src/a.ts", `import { composioToolExecutorFromEnv } from "@repo/connections";`);
    escrever("apps/api/package.json", JSON.stringify({ dependencies: { "@repo/connections": "workspace:*" } }));
    escrever("apps/worker/package.json", JSON.stringify({ dependencies: { "@repo/connections": "workspace:*" } }));

    expect(violacoes(raiz)).toEqual([]);
  });

  it.each([
    ["packages/domain", "@repo/routing"],
    ["packages/domain", "@repo/voice"],
    ["packages/agents", "@repo/routing"],
    ["packages/agents", "@repo/voice"],
    ["packages/domain", "@repo/agent-files"],
    ["packages/agents", "@repo/agent-files"],
  ])("%s nao importa %s", (area, proibido) => {
    escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);
    escrever(`${area}/src/b.ts`, `import { y } from "../../${proibido.slice("@repo/".length)}/src/index";`);

    expect(atravessadas()).toEqual([
      `${area}/src/a.ts -> ${proibido}`,
      `${area}/src/b.ts -> ../../${proibido.slice("@repo/".length)}/src/index`,
    ]);
  });

  describe("packages/agent-files (so o sistema de arquivos)", () => {
    it.each([
      "@repo/domain",
      "@repo/domain/persistence",
      "@repo/agents",
      "@repo/agents/store",
      "@repo/contracts",
      "@repo/sqlite",
      "node:sqlite",
      "better-sqlite3",
      "@earendil-works/pi-ai",
      "@repo/api",
      "@repo/worker",
    ])("nao importa %s", (proibido) => {
      escrever("packages/agent-files/src/a.ts", `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`packages/agent-files/src/a.ts -> ${proibido}`]);
    });

    it("recusa a dependencia declarada no package.json, mesmo sem import", () => {
      escrever("packages/agent-files/package.json", JSON.stringify({ dependencies: { "@repo/domain": "workspace:*" } }));

      expect(atravessadas()).toEqual(["packages/agent-files/package.json -> @repo/domain"]);
    });

    it("aceita o node de arquivos e o proprio codigo; a API e o worker o podem usar", () => {
      escrever("packages/agent-files/src/a.ts", `import { readFile } from "node:fs/promises";\nimport "./b";`);
      escrever("apps/api/src/a.ts", `import { s } from "@repo/agent-files";`);
      escrever("apps/worker/src/a.ts", `import { s } from "@repo/agent-files";`);
      escrever("apps/worker/package.json", JSON.stringify({ dependencies: { "@repo/agent-files": "workspace:*" } }));

      expect(violacoes(raiz)).toEqual([]);
    });
  });

  describe("packages/vault (a cifra: sem banco, sem rede, sem dominio, sem agentes, sem pi)", () => {
    const area = "packages/vault";

    it.each([
      "@repo/domain",
      "@repo/domain/persistence",
      "@repo/agents",
      "@repo/agents/store",
      "@repo/sqlite",
      "@repo/runtime",
      "@repo/contracts",
      "@repo/api",
      "@repo/worker",
      "@earendil-works/pi-ai",
      "node:sqlite",
      "better-sqlite3",
      "node:net",
      "net",
      "node:http",
      "http",
      "node:https",
      "node:http2",
      "node:tls",
      "node:dgram",
      "node:dns/promises",
      "undici",
    ])("nao importa %s", (proibido) => {
      escrever(`${area}/src/a.ts`, `import { x } from "${proibido}";`);

      expect(atravessadas()).toEqual([`${area}/src/a.ts -> ${proibido}`]);
    });

    it.each(["fetch(url)", "new WebSocket(url)"])("nao fala com a rede pelos globais (%s)", (expressao) => {
      escrever(`${area}/src/a.ts`, `export const x = (url: string) => ${expressao};`);

      expect(violacoes(raiz)).toHaveLength(1);
    });

    it("aceita o node de cifra e de arquivos", () => {
      escrever(`${area}/src/a.ts`, `import { randomBytes } from "node:crypto";\nimport { writeFileSync } from "node:fs";\nconst v = process.env.VAULT_PRIVATE_KEY;`);

      expect(violacoes(raiz)).toEqual([]);
    });

    it.each(["./open", "./hpke-open", "./keygen"])("a entrada de cifrar nao alcanca %s, nem por outro arquivo", (abre) => {
      escrever(`${area}/src/seal.ts`, `import { a } from "./meio";`);
      escrever(`${area}/src/meio.ts`, `export * from "${abre}";`);
      escrever(`${area}/src/${abre.slice(2)}.ts`, "export const a = 1;");

      expect(atravessadas()).toEqual([`${area}/src/seal.ts -> ${area}/src/${abre.slice(2)}.ts`]);
    });
  });

  it.each([
    ["./open.js", "packages/vault/src/open.ts", "packages/vault/src/open.ts"],
    ["./keygen", "packages/vault/src/keygen/index.ts", "packages/vault/src/keygen.ts"],
  ])("a entrada de cifrar nao alcanca a de abrir escrita como %s", (especificador, arquivo, alvo) => {
    escrever("packages/vault/src/seal.ts", `import { a } from "${especificador}";`);
    escrever(arquivo, "export const a = 1;");

    expect(atravessadas()).toEqual([`packages/vault/src/seal.ts -> ${alvo}`]);
  });

  describe("quem usa o vault", () => {
    it("a API so importa a entrada de cifrar", () => {
      const proibidos = ["@repo/vault", "@repo/vault/open", "@repo/vault/keygen", "../../../packages/vault/src/open", "../../../packages/vault/src/seal"];
      proibidos.forEach((proibido, i) => escrever(`apps/api/src/a${i}.ts`, `import { x } from "${proibido}";`));
      escrever("apps/api/src/b.ts", `import { sealSecret } from "@repo/vault/seal";`);

      expect(atravessadas()).toEqual(proibidos.map((proibido, i) => `apps/api/src/a${i}.ts -> ${proibido}`));
    });

    it.each(["packages/domain", "packages/runtime", "packages/contracts", "apps/web", "apps/auth", "apps/mcp", "apps/agent-box"])(
      "%s nao usa o vault",
      (area) => {
        escrever(`${area}/src/a.ts`, `import { x } from "@repo/vault/seal";`);

        expect(atravessadas()).toEqual([`${area}/src/a.ts -> @repo/vault/seal`]);
      },
    );

    it("o worker abre, e a API cifra e declara o pacote", () => {
      escrever("apps/worker/src/a.ts", `import { openSecret } from "@repo/vault/open";\nconst v = process.env.VAULT_PRIVATE_KEY;`);
      escrever("apps/api/src/a.ts", `import { sealSecret } from "@repo/vault/seal";`);
      escrever("apps/api/package.json", JSON.stringify({ dependencies: { "@repo/vault": "workspace:*" } }));
      escrever("apps/worker/package.json", JSON.stringify({ dependencies: { "@repo/vault": "workspace:*" } }));

      expect(violacoes(raiz)).toEqual([]);
    });

    it.each([
      "process.env.VAULT_PRIVATE_KEY",
      'process.env["VAULT_PRIVATE_KEY"]',
      "const { VAULT_PRIVATE_KEY: chave } = env",
      "z.object({ VAULT_PRIVATE_KEY: z.string() })",
      "const nome = `${prefixo}VAULT_PRIVATE_KEY`",
    ])("a API nao le VAULT_PRIVATE_KEY (%s)", (codigo) => {
      escrever("apps/api/src/a.ts", `${codigo};`);

      expect(atravessadas()).toEqual(["apps/api/src/a.ts -> VAULT_PRIVATE_KEY"]);
    });

    it("um comentario ou um teste da API pode citar o nome, e a publica pode ser lida", () => {
      escrever("apps/api/src/a.ts", `// VAULT_PRIVATE_KEY fica so no worker\nconst v = process.env.VAULT_PUBLIC_KEY;`);
      escrever("apps/api/src/a.test.ts", `const semPrivada = { VAULT_PRIVATE_KEY: undefined };`);

      expect(violacoes(raiz)).toEqual([]);
    });
  });

  it("o worker usa o roteamento e a voz; a API tambem os pode usar", () => {
    escrever("apps/worker/src/a.ts", `import { r } from "@repo/routing";\nimport { v } from "@repo/voice";`);
    escrever("apps/worker/package.json", JSON.stringify({ dependencies: { "@repo/routing": "workspace:*", "@repo/voice": "workspace:*" } }));

    expect(violacoes(raiz)).toEqual([]);
  });

  it.each([
    ["@repo/agents", "@repo/agents"],
    ["@repo/agents/testing", "@repo/agents/testing"],
    ["../../../packages/agents/src/index", "../../../packages/agents/src/index"],
  ])("a API so importa @repo/agents/store e /catalog: %s e recusado", (importado, alvo) => {
    escrever("apps/api/src/a.ts", `import { x } from "${importado}";`);

    expect(atravessadas()).toEqual([`apps/api/src/a.ts -> ${alvo}`]);
  });

  it("a API importa @repo/agents/store e @repo/agents/catalog e declara @repo/agents no package.json", () => {
    escrever("apps/api/src/a.ts", `import { AgentsStore } from "@repo/agents/store";\nimport { modelOptions } from "@repo/agents/catalog";\nimport type { R } from "@repo/agents/store";`);
    escrever("apps/api/package.json", JSON.stringify({ dependencies: { "@repo/agents": "workspace:*" } }));

    expect(violacoes(raiz)).toEqual([]);
  });

  it("pega toda forma de importar, tambem pelo caminho relativo", () => {
    const alvo = "../../agents/src/index";
    escrever("packages/domain/src/a.ts", `export * from "${alvo}";`);
    escrever("packages/domain/src/b.ts", `import "${alvo}";`);
    escrever("packages/domain/src/c.ts", `export const load = () => import("${alvo}");`);
    escrever("packages/domain/src/d.cjs", `const agents = require("${alvo}");`);
    escrever("packages/domain/src/e.ts", `export type A = import("${alvo}").A;`);
    escrever("packages/domain/src/f.test.ts", `import { x } from "${alvo}";`);
    escrever("packages/domain/src/g.cjs", `const agents = module.require("${alvo}");`);
    escrever("packages/domain/src/h.ts", `export {};\ndeclare module "${alvo}" { interface A {} }`);
    escrever("packages/domain/src/i.ts", `import agents = require("${alvo}");`);

    expect(atravessadas()).toEqual(
      ["a.ts", "b.ts", "c.ts", "d.cjs", "e.ts", "f.test.ts", "g.cjs", "h.ts", "i.ts"].map((file) => `packages/domain/src/${file} -> ${alvo}`),
    );
  });

  it("recusa a dependencia declarada no package.json, mesmo sem import", () => {
    escrever("apps/worker/package.json", JSON.stringify({ dependencies: { "@repo/api": "workspace:*" } }));

    expect(atravessadas()).toEqual(["apps/worker/package.json -> @repo/api"]);
  });

  it("segue o nome que o pacote declara", () => {
    escrever("packages/agents/package.json", JSON.stringify({ name: "@braid/agentes" }));
    escrever("packages/domain/src/a.ts", `import { x } from "@braid/agentes";`);

    expect(atravessadas()).toEqual(["packages/domain/src/a.ts -> @braid/agentes"]);
  });

  it("deixa passar o que as fronteiras permitem", () => {
    escrever(
      "apps/api/src/a.ts",
      `import { a } from "@repo/domain";\nimport { b } from "@repo/agents/store";\n// import "@repo/worker";\nimport c from "./worker";`,
    );
    escrever("apps/worker/src/a.ts", `import { a } from "@repo/domain";\nimport { b } from "@repo/agents";`);
    escrever("packages/domain/src/a.ts", `import { db } from "@repo/sqlite";\nimport { join } from "node:path";`);
    escrever("packages/domain/dist/a.js", `require("@repo/agents");`);
    escrever("packages/domain/node_modules/x/a.js", `require("@repo/agents");`);

    expect(violacoes(raiz)).toEqual([]);
  });

  it.each([
    "node:sqlite",
    "node:fs",
    "fs/promises",
    "path",
    "@repo/sqlite",
    "better-sqlite3",
    "sqlite3",
    "@repo/domain",
    "@repo/agents",
    "../../sqlite/src/index",
  ])("contracts nao importa %s", (proibido) => {
    escrever("packages/contracts/src/a.ts", `import { x } from "${proibido}";`);

    expect(atravessadas()).toEqual([`packages/contracts/src/a.ts -> ${proibido}`]);
  });

  it.each(["process.env.TZ", "Buffer.from('a')", "__dirname", "__filename", "setImmediate(() => 1)"])(
    "contracts nao usa a API do Node em %s",
    (expressao) => {
      escrever("packages/contracts/src/a.ts", `export const x = () => ${expressao};`);

      expect(violacoes(raiz)).toHaveLength(1);
    },
  );

  it("contracts nao usa os tipos do Node", () => {
    escrever("packages/contracts/src/a.ts", "export type Env = NodeJS.ProcessEnv;");

    expect(atravessadas()).toEqual(["packages/contracts/src/a.ts -> NodeJS"]);
  });

  it("contracts nao declara SQLite como dependencia", () => {
    escrever("packages/contracts/package.json", JSON.stringify({ devDependencies: { "better-sqlite3": "1" } }));

    expect(atravessadas()).toEqual(["packages/contracts/package.json -> better-sqlite3"]);
  });

  it("contracts aceita o zod, um campo chamado process e o que so os testes dele usam", () => {
    escrever(
      "packages/contracts/src/a.ts",
      `import { z } from "zod";\n// process.env\nexport const s = z.object({ process: z.string(), Buffer: z.string() });\nexport const p = (v: { process: string }) => v.process + "Buffer";`,
    );
    escrever("packages/contracts/src/a.test.ts", `import { readFileSync } from "node:fs";\nprocess.cwd();`);

    expect(violacoes(raiz)).toEqual([]);
  });
});
