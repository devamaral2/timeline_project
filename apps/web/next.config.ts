import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security/security-headers";

/**
 * O Next so procura arquivos .env dentro do proprio app (apps/web). Como as duas
 * aplicacoes compartilham um unico .env na raiz do monorepo, ele e carregado aqui.
 *
 * `process.loadEnvFile` NAO sobrescreve variaveis ja definidas, entao `.env.local`
 * vem primeiro para ter precedencia sobre `.env` — a mesma convencao do Next.
 */
for (const fileName of [".env.local", ".env"]) {
  const path = resolve(__dirname, "../..", fileName);
  if (existsSync(path)) process.loadEnvFile(path);
}

/**
 * O backend nao e exposto para fora do servidor: o browser fala com o Next, que
 * repassa /api/* ao gateway (o auth). O rewrite encaminha os headers, entao o
 * `Authorization` chega a ele sem codigo de proxy nosso no meio.
 *
 * `/auth/*` nao tem rewrite de proposito (ADR 0083): o que o navegador pede ao
 * auth passa pelas rotas de `/api/session/*`, que conferem a origem e o corpo.
 */
const backendUrl = process.env.BACKEND_URL ?? "http://127.0.0.1:3002";

const nextConfig: NextConfig = {
  ...(process.env.E2E_NEXT_BUILD_ID
    ? {
        distDir: `.next-e2e-${process.env.E2E_NEXT_BUILD_ID}`,
        // O botao das ferramentas de dev fica no canto inferior esquerdo, em cima da primeira aba da barra: no e2e (so dev) ele
        // interceptava o toque nela. Fora do e2e continua ligado.
        devIndicators: false as const,
      }
    : {}),
  // O navegador embutido acessa o dev server por 127.0.0.1; sem esta origem,
  // o Next bloqueia os chunks HMR/client e a hidratação nunca acontece.
  // `*.localhost` e `*.braid.local` cobrem os domínios do Caddy
  // (web.<worktree>.localhost e <worktree>.braid.local).
  allowedDevOrigins: ["127.0.0.1", "*.localhost", "*.braid.local"],
  // Sem o `X-Powered-By: Next.js`, que so diz a quem ataca o que procurar.
  poweredByHeader: false,
  headers: () => [{ source: "/:path*", headers: securityHeaders({ dev: process.env.NODE_ENV !== "production" }) }],
  /**
   * `standalone` faz o next build emitir .next/standalone: um server.js mais
   * apenas o node_modules que o tracing provou necessario. E o que deixa o
   * estagio final da imagem do web sem nenhum pnpm install.
   *
   * Num monorepo o tracing precisa saber onde a raiz fica. Sem isso ele para
   * em apps/web e deixa @repo/timeline e @repo/theme de fora do bundle.
   */
  output: "standalone",
  outputFileTracingRoot: resolve(__dirname, "../.."),
  rewrites: () => [
    { source: "/api/:path*", destination: `${backendUrl}/api/:path*` },
  ],
};

export default nextConfig;
