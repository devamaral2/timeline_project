import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { shared } from "./vitest.shared.mts";

/** Os testes de unidade, um projeto por app e pacote. A integracao vive em `vitest.integration.config.mts`. */
export default defineConfig({
  ...shared,
  test: {
    ...shared.test,
    projects: [
      {
        test: {
          name: "residuos",
          root: ".",
          environment: "node",
          include: ["test/residuos/**/*.test.ts"],
        },
      },
      {
        test: {
          // As fronteiras entre pacotes e apps, tambem as dos que ainda vao nascer.
          name: "arquitetura",
          root: ".",
          environment: "node",
          include: ["test/arquitetura/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "corpos",
          root: ".",
          environment: "node",
          include: ["test/corpos/**/*.test.ts"],
        },
      },
      {
        resolve: { alias: { "@": fileURLToPath(new URL("./apps/web/src", import.meta.url)) } },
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
        test: {
          name: "api",
          root: "./apps/api",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "worker",
          root: "./apps/worker",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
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
        test: {
          name: "mcp",
          root: "./apps/mcp",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        // O box do coder (ADR 0050): servidor MCP de ferramentas; so o token por execucao vem de um pacote (`@repo/runtime/auth-run-token`).
        test: {
          name: "agent-box",
          root: "./apps/agent-box",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts", "scripts/**/*.test.mjs"],
        },
      },
      {
        // O controlador dos boxes (ADR 0057): o nome, o endereco e o segredo de cada box vem de `@repo/runtime/user-box`.
        test: {
          name: "box-controller",
          root: "./apps/box-controller",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "transcriber",
          root: "./apps/transcriber",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "extension",
          root: "./apps/extension",
          // A leitura da pagina e DOM puro; as APIs `chrome.*` ficam no service worker, fora dos testes.
          environment: "jsdom",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "contracts",
          root: "./packages/contracts",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "theme",
          root: "./packages/theme",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "timeline",
          root: "./packages/timeline",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "sqlite",
          root: "./packages/sqlite",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "runtime",
          root: "./packages/runtime",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "domain",
          root: "./packages/domain",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "agents",
          root: "./packages/agents",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "routing",
          root: "./packages/routing",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "sanitizer",
          root: "./packages/sanitizer",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "voice",
          root: "./packages/voice",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "claude-code",
          root: "./packages/claude-code",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "agent-files",
          root: "./packages/agent-files",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "generative-ui",
          root: "./packages/generative-ui",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "connections",
          root: "./packages/connections",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
          exclude: ["src/**/*.integration.{test,spec}.ts"],
        },
      },
      {
        test: {
          name: "vault",
          root: "./packages/vault",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
    ],
  },
});
