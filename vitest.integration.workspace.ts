import { defineWorkspace } from "vitest/config";
import { fileURLToPath } from "node:url";

const resolve = (relativePath: string) =>
  fileURLToPath(new URL(relativePath, import.meta.url));

/**
 * Como no workspace unitario, os packages sao resolvidos direto do fonte. As
 * linhas de base HTTP da API e do Auth sobem os apps de verdade e importam os
 * contratos em runtime, entao nao podem depender de um `dist/` ja construido.
 */
export const packageAliases = {
  "@repo/contracts/schemas": resolve("./packages/contracts/src/schemas.ts"),
  "@repo/contracts/agent-runs": resolve("./packages/contracts/src/agent-runs/index.ts"),
  "@repo/contracts/access-key": resolve("./packages/contracts/src/access-key.ts"),
  "@repo/contracts/device-key": resolve("./packages/contracts/src/device-key.ts"),
  "@repo/contracts/share-link": resolve("./packages/contracts/src/share-link.ts"),
  "@repo/contracts/youtube": resolve("./packages/contracts/src/youtube.ts"),
  "@repo/contracts/vault": resolve("./packages/contracts/src/vault.ts"),
  "@repo/contracts/external-writes": resolve("./packages/contracts/src/external-writes.ts"),
  "@repo/contracts/custom-providers": resolve("./packages/contracts/src/custom-providers.ts"),
  "@repo/contracts/providers": resolve("./packages/contracts/src/providers.ts"),
  "@repo/contracts/artifact-types": resolve("./packages/contracts/src/artifact-types.ts"),
  "@repo/contracts/data-origin": resolve("./packages/contracts/src/data-origin.ts"),
  "@repo/contracts/computer-screen": resolve("./packages/contracts/src/computer-screen.ts"),
  "@repo/contracts/computer-power": resolve("./packages/contracts/src/computer-power.ts"),
  "@repo/contracts/local-models": resolve("./packages/contracts/src/local-models.ts"),
  "@repo/contracts": resolve("./packages/contracts/src/index.ts"),
  "@repo/theme": resolve("./packages/theme/src/index.ts"),
  "@repo/timeline": resolve("./packages/timeline/src/index.ts"),
  // O cliente SQLite compartilhado (ADR 0024).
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
    resolve: { alias: packageAliases },
    test: {
      // Processos filhos de verdade disputando o mesmo arquivo SQLite.
      name: "sqlite-integration",
      root: "./packages/sqlite",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "domain-integration",
      root: "./packages/domain",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      // Cada arquivo de teste abre o proprio SQLite num diretorio temporario (ADR 0024): sem container.
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // O agents.db de verdade num arquivo temporario, com o provedor de LLM roteirizado do pi.
      name: "agents-integration",
      root: "./packages/agents",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 60_000,
      testTimeout: 60_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // Sem banco e sem rede (o guarda de rede barra): as portas do roteamento entram por injecao. Ainda sem testes.
      name: "routing-integration",
      root: "./packages/routing",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // Idem: a voz so ganha integracao se a fatia dela precisar.
      name: "voice-integration",
      root: "./packages/voice",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "api-integration",
      root: "./apps/api",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      // Cada arquivo de teste abre o proprio SQLite num diretorio temporario (ADR 0024): sem container.
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // O worker sobre app.db e agents.db de verdade, em arquivos temporarios.
      name: "worker-integration",
      root: "./apps/worker",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // O agente com papel no worker (ADR 0050): o handler do `chat-turn` com o `AgentWorker` de verdade, o MCP do app e a API
      // de verdade no mesmo processo, sobre `agents.db` e `app.db` temporarios e o provedor roteirizado do pi: as quedas e as
      // retomadas, que so a costura entre o worker, a API e o `apps/mcp` mostra.
      name: "general-agent",
      root: "./test/general-agent",
      environment: "node",
      include: ["**/*.test.ts"],
      setupFiles: ["../integration/network-guard.ts"],
      hookTimeout: 60_000,
      testTimeout: 60_000,
      fileParallelism: false,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // Os pods da API e do worker (ADR 0071) com processos e sinais de verdade: as migrations, a API e o worker construidos. O nome do
      // projeto vem de quando um supervisor juntava os dois processos (#350).
      name: "supervisor",
      root: "./test/supervisor",
      environment: "node",
      include: ["**/*.test.ts"],
      hookTimeout: 240_000,
      testTimeout: 60_000,
      fileParallelism: false,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // A fatia vertical de agent_runs: a API de verdade (Fastify no loopback) e o runtime do worker no mesmo processo,
      // sobre app.db e agents.db temporarios e o provedor roteirizado do pi.
      name: "agent-runs",
      root: "./test/agent-runs",
      environment: "node",
      include: ["**/*.test.ts"],
      setupFiles: ["../integration/network-guard.ts"],
      hookTimeout: 60_000,
      testTimeout: 60_000,
      fileParallelism: false,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // O vault (ADR 0066): a API de verdade, o banco como fila e o contexto `domain` do worker, com duas pessoas e servicos
      // de mentira.
      name: "vault-flow",
      root: "./test/vault",
      environment: "node",
      include: ["**/*.test.ts"],
      setupFiles: ["../integration/network-guard.ts"],
      hookTimeout: 60_000,
      testTimeout: 60_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // A avaliacao do modelo (#456) provada com respostas de mentira: os casos, as partes e o relatorio. A de verdade roda
      // so por `pnpm eval:modelo` (`vitest.eval.workspace.ts`).
      name: "model-eval",
      root: "./test/model-eval",
      environment: "node",
      include: ["**/*.test.ts"],
      setupFiles: ["../integration/network-guard.ts"],
      hookTimeout: 60_000,
      testTimeout: 60_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // A chave de acesso (ADR 0060): o auth de verdade na frente da API de verdade, com duas pessoas.
      name: "access-keys",
      root: "./test/access-keys",
      environment: "node",
      include: ["**/*.test.ts"],
      setupFiles: ["../integration/network-guard.ts"],
      hookTimeout: 60_000,
      testTimeout: 60_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      // A matriz de isolamento entre pessoas (#547): o auth de verdade na frente da API de verdade, com cada rota do registro
      // dos dois e cada tipo de credencial.
      name: "isolamento",
      root: "./test/isolamento",
      environment: "node",
      include: ["**/*.test.ts"],
      setupFiles: ["../integration/network-guard.ts"],
      hookTimeout: 120_000,
      testTimeout: 60_000,
    },
  },
  {
    resolve: { alias: packageAliases },
    test: {
      name: "auth-integration",
      root: "./apps/auth",
      environment: "node",
      include: ["src/**/*.integration.test.ts"],
      setupFiles: ["../../test/integration/network-guard.ts"],
      hookTimeout: 30_000,
      testTimeout: 30_000,
    },
  },
]);
