import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

const resolve = (relativePath: string) => fileURLToPath(new URL(relativePath, import.meta.url));

/**
 * Os packages sao resolvidos direto do fonte TypeScript, e nao de `dist/`: um `vitest run` nao precisa de build antes, nem
 * o da integracao, que sobe os apps de verdade e importa os contratos em runtime.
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

/**
 * O que toda config da raiz traz, e os projetos dela herdam.
 *
 * O padrao do vitest e um worker por nucleo: 3,8 GB e a maquina inteira para uma suite so. Com quatro, a mesma suite usa
 * metade da memoria e um terco menos de CPU, e varios agentes testam ao mesmo tempo. `--maxWorkers` na linha de comando vence.
 */
export const shared = {
  resolve: { alias: packageAliases },
  test: { maxWorkers: Math.max(1, Math.min(4, availableParallelism() - 1)) },
};
