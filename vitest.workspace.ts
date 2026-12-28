import { defineWorkspace } from "vitest/config";
import { fileURLToPath } from "node:url";

const resolve = (relativePath: string) =>
  fileURLToPath(new URL(relativePath, import.meta.url));

/**
 * Os packages sao resolvidos direto do fonte TypeScript, e nao de `dist/`.
 * Assim `npm run --silent test:ai` continua sendo um unico `vitest run`, sem
 * precisar buildar nada antes.
 */
const packageAliases = {
  "@repo/contracts/schemas": resolve("./packages/contracts/src/schemas.ts"),
  "@repo/contracts/agent-runs": resolve("./packages/contracts/src/agent-runs/index.ts"),
  "@repo/contracts/access-key": resolve("./packages/contracts/src/access-key.ts"),
  "@repo/contracts/device-key": resolve("./packages/contracts/src/device-key.ts"),
  "@repo/contracts/share-link": resolve("./packages/contracts/src/share-link.ts"),
  "@repo/contracts/youtube": resolve("./packages/contracts/src/youtube.ts"),
  "@repo/contracts/vault": resolve("./packages/contracts/src/vault.ts"),
  "@repo/contracts/external-writes": resolve("./packages/contracts/src/external-writes.ts"),
  "@repo/contracts/providers": resolve("./packages/contracts/src/providers.ts"),
  "@repo/contracts/artifact-types": resolve("./packages/contracts/src/artifact-types.ts"),
  "@repo/contracts/data-origin": resolve("./packages/contracts/src/data-origin.ts"),
  "@repo/contracts/computer-screen": resolve("./packages/contracts/src/computer-screen.ts"),
  "@repo/contracts/computer-power": resolve("./packages/contracts/src/computer-power.ts"),
  "@repo/contracts/local-models": resolve("./packages/contracts/src/local-models.ts"),
  "@repo/contracts": resolve("./packages/contracts/src/index.ts"),
  "@repo/theme": resolve("./packages/theme/src/index.ts"),
  "@repo/timeline": resolve("./packages/timeline/src/index.ts"),
  "@repo/sqlite": resolve("./packages/sqlite/src/index.ts"),
  // Logger, .env da raiz e relogio das varreduras, partilhados pela API e pelo worker.
  "@repo/runtime/auth-badge": resolve("./packages/runtime/src/auth-badge.ts"),
  "@repo/runtime/auth-box-request": resolve("./packages/runtime/src/auth-box-request.ts"),
  "@repo/runtime/auth-run-token": resolve("./packages/runtime/src/auth-run-token.ts"),
  "@repo/runtime/content-frame": resolve("./packages/runtime/src/content-frame.ts"),
  "@repo/runtime/machine-owner": resolve("./packages/runtime/src/machine-owner.ts"),
  "@repo/runtime/user-box": resolve("./packages/runtime/src/user-box.ts"),
  "@repo/runtime/screen-token": resolve("./packages/runtime/src/screen-token.ts"),
  "@repo/runtime/ssrf-guard": resolve("./packages/runtime/src/ssrf-guard.ts"),
  "@repo/runtime/filter-proxy": resolve("./packages/runtime/src/filter-proxy.ts"),
  "@repo/runtime": resolve("./packages/runtime/src/index.ts"),
  // O dominio do produto (app.db): as subentradas vem antes da raiz, que e prefixo delas.
  "@repo/domain/persistence": resolve("./packages/domain/src/persistence/index.ts"),
  "@repo/domain/testing": resolve("./packages/domain/src/testing/index.ts"),
  "@repo/domain": resolve("./packages/domain/src/index.ts"),
  // O subcaminho do banco dos agentes vem antes do pacote: o alias casa por prefixo.
  "@repo/agents/store/testing": resolve("./packages/agents/src/store-testing.ts"),
  "@repo/agents/store": resolve("./packages/agents/src/store.ts"),
  "@repo/agents/catalog": resolve("./packages/agents/src/catalog.ts"),
  "@repo/agents/testing": resolve("./packages/agents/src/testing/index.ts"),
  // O laco do agente no worker (ADR 0050): o runtime sem banco.
  "@repo/agents/runtime/testing": resolve("./packages/agents/src/runtime-testing.ts"),
  "@repo/agents/runtime": resolve("./packages/agents/src/runtime.ts"),
  "@repo/agents": resolve("./packages/agents/src/index.ts"),
  // Roteamento (JEV) e voz: sem banco, sem dominio e sem o pi, so portas injetadas pelo worker.
  "@repo/routing": resolve("./packages/routing/src/index.ts"),
  "@repo/voice": resolve("./packages/voice/src/index.ts"),
  // O sanitizador (#446): funcao pura, usada pela API e pelo worker.
  "@repo/sanitizer": resolve("./packages/sanitizer/src/index.ts"),
  // As skills e os agentes como arquivos (ADR 0005): so o sistema de arquivos, usado pela API e pelo worker.
  "@repo/agent-files": resolve("./packages/agent-files/src/index.ts"),
  // O Claude Code da assinatura (ADR 0037), usado pela API e pelo worker: so o Agent SDK, os contratos e o runtime.
  "@repo/claude-code": resolve("./packages/claude-code/src/index.ts"),
  // A cifra do vault (ADR 0066), sem raiz: a API usa so a entrada de cifrar, o worker tambem a de abrir.
  "@repo/vault/seal": resolve("./packages/vault/src/seal.ts"),
  "@repo/vault/open": resolve("./packages/vault/src/open.ts"),
  "@repo/vault/keygen": resolve("./packages/vault/src/keygen.ts"),
  // Conexoes externas e Composio (ADR 0049), usado pela API e pelo worker: so o SDK @composio/core e os contratos.
  "@repo/connections": resolve("./packages/connections/src/index.ts"),
  // As telas que o agente desenha (ADR 0073): o subcaminho do texto vem antes do pacote, que e prefixo dele.
  "@repo/generative-ui/view": resolve("./packages/generative-ui/src/view/index.ts"),
  "@repo/generative-ui/answer": resolve("./packages/generative-ui/src/answer.ts"),
  "@repo/generative-ui": resolve("./packages/generative-ui/src/index.ts"),
};

export default defineWorkspace([
  {
    test: {
      name: "residuos",
      root: ".",
      environment: "node",
      include: ["test/residuos/**/*.test.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // As fronteiras entre pacotes e apps, tambem as dos que ainda vao nascer.
      name: "arquitetura",
      root: ".",
      environment: "node",
      include: ["test/arquitetura/**/*.test.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "corpos",
      root: ".",
      environment: "node",
      include: ["test/corpos/**/*.test.ts"],
    },
  },
  {
    resolve: { alias: { ...packageAliases, "@": resolve("./apps/web/src") } },
    test: {
      name: "web",
      root: "./apps/web",
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      include: ["src/**/*.{test,spec}.{ts,tsx}"],
      exclude: ["src/**/*.integration.{test,spec}.{ts,tsx}"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "api",
      root: "./apps/api",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "worker",
      root: "./apps/worker",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "auth",
      root: "./apps/auth",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    // So o token por execucao vem de um pacote (`@repo/runtime/auth-run-token`).
    resolve: { alias: packageAliases },
    test: {
      name: "mcp",
      root: "./apps/mcp",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    // O box do coder (ADR 0050): servidor MCP de ferramentas; so o token por execucao vem de um pacote (`@repo/runtime/auth-run-token`).
    resolve: { alias: packageAliases },
    test: {
      name: "agent-box",
      root: "./apps/agent-box",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts", "scripts/**/*.test.mjs"],
    },
  },
  {
    // O controlador dos boxes (ADR 0057): o nome, o endereco e o segredo de cada box vem de `@repo/runtime/user-box`.
    resolve: { alias: packageAliases },
    test: {
      name: "box-controller",
      root: "./apps/box-controller",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "transcriber",
      root: "./apps/transcriber",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    // O programa que roda os modelos locais para o web (ADR 0100): processos e servidores de verdade, todos locais.
    resolve: { alias: packageAliases },
    test: {
      name: "local-models",
      root: "./apps/local-models",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "extension",
      root: "./apps/extension",
      // A leitura da pagina e DOM puro; as APIs `chrome.*` ficam no service worker, fora dos testes.
      environment: "jsdom",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "contracts",
      root: "./packages/contracts",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "theme",
      root: "./packages/theme",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "timeline",
      root: "./packages/timeline",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },  {
    resolve: { alias: packageAliases },
    test: {
      name: "sqlite",
      root: "./packages/sqlite",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "runtime",
      root: "./packages/runtime",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "domain",
      root: "./packages/domain",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "agents",
      root: "./packages/agents",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "routing",
      root: "./packages/routing",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "sanitizer",
      root: "./packages/sanitizer",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "voice",
      root: "./packages/voice",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "claude-code",
      root: "./packages/claude-code",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "agent-files",
      root: "./packages/agent-files",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "generative-ui",
      root: "./packages/generative-ui",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "connections",
      root: "./packages/connections",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
      exclude: ["src/**/*.integration.{test,spec}.ts"],
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "vault",
      root: "./packages/vault",
      environment: "node",
      include: ["src/**/*.{test,spec}.ts"],
    },
  },
]);
