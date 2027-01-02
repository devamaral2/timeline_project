import { defineConfig } from "vitest/config";
import { shared } from "./vitest.shared.mts";

export default defineConfig({
  ...shared,
  test: {
    ...shared.test,
    projects: [
      {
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
        test: {
          // A avaliacao do modelo (#456) provada com respostas de mentira: os casos, as partes e o relatorio. A de verdade roda
          // so por `pnpm eval:modelo` (`vitest.eval.config.mts`).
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
    ],
  },
});
