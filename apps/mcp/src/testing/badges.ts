import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { ACCESS_KEY_PREFIX } from "@repo/contracts/access-key";
import { AUTH_RUN_TOKEN_TYPE } from "@repo/runtime/auth-run-token";
import { AUTH_BADGE_TYPE, type AuthPublicKeys, BADGE_HEADER, BADGE_TTL_SECONDS, type BadgeAudience } from "@repo/runtime/auth-badge";

/**
 * O que os testes do MCP usam no lugar do auth (ADR 0070): o cracha que ele assina no pedido que repassa ao `/mcp`. O MCP de
 * verdade so atende pedido com cracha valido; aqui o cracha sai do proprio Bearer do teste (a chave de acesso ou o token por
 * execucao), como o auth o assinaria depois de conferi-lo.
 */

/** Com que chave o cracha e assinado: a do JWKS que o servidor do teste le. */
export interface BadgeSigning {
  privateKey: KeyObject;
  kid: string;
}

const KID = "test-badge-key";
const pair = generateKeyPairSync("ed25519");

/** Um auth de mentira com so a chave de teste, para os servidores que nao tem JWKS proprio. */
export const testSigning: BadgeSigning = { privateKey: pair.privateKey, kid: KID };
export const testAuthKeys: AuthPublicKeys = { publicKeyFor: async (kid) => (kid === KID ? pair.publicKey.export({ format: "jwk" }) : null) };

export interface BadgeOptions {
  audience?: BadgeAudience;
  /** O relogio do servidor sob teste, em milissegundos; padrao: agora. */
  now?: number;
  method?: string;
  path?: string;
  ttl?: number;
  signing?: BadgeSigning;
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A pessoa e a execucao que o token por execucao diz, lidas sem conferir a assinatura: so para o teste montar o cracha. */
function runClaims(bearer: string): { sub: string; run: string } | undefined {
  try {
    const claims = JSON.parse(Buffer.from(bearer.split(".")[1] ?? "", "base64url").toString()) as { sub?: unknown; run?: unknown };
    return typeof claims.sub === "string" && typeof claims.run === "string" ? { sub: claims.sub, run: claims.run } : undefined;
  } catch {
    return undefined;
  }
}

/** Um token por execucao com destino ao MCP, assinado com a chave de `testAuthKeys`. */
export function runTokenForTest(): string {
  const iat = Math.floor(Date.now() / 1000);
  const claims = { sub: "u-1", run: "run-1", role: "organizador", prj: null, aud: "app-mcp", iat, exp: iat + 600, jti: "j-1" };
  const input = `${part({ alg: "EdDSA", typ: AUTH_RUN_TOKEN_TYPE, kid: KID })}.${part(claims)}`;
  return `${input}.${sign(null, Buffer.from(input), testSigning.privateKey).toString("base64url")}`;
}

/** O cracha de um `POST /mcp` com este Bearer, no cabecalho que o auth usa. */
export function mcpBadge(bearer: string, options: BadgeOptions = {}): Record<string, string> {
  const signing = options.signing ?? testSigning;
  const run = bearer.startsWith(ACCESS_KEY_PREFIX) ? undefined : runClaims(bearer);
  const iat = Math.floor((options.now ?? Date.now()) / 1000);
  const payload = {
    sub: run?.sub ?? "pessoa-da-chave",
    crd: run ? "run-token" : "access-key",
    sid: null,
    adm: false,
    prm: null,
    run: run?.run ?? null,
    mth: options.method ?? "POST",
    pth: options.path ?? "/mcp",
    aud: options.audience ?? "mcp",
    iat,
    exp: iat + (options.ttl ?? BADGE_TTL_SECONDS),
    jti: `jti-${Math.random()}`,
  };
  const input = `${part({ alg: "EdDSA", typ: AUTH_BADGE_TYPE, kid: signing.kid })}.${part(payload)}`;
  return { [BADGE_HEADER]: `${input}.${sign(null, Buffer.from(input), signing.privateKey).toString("base64url")}` };
}

export interface BadgedFetchOptions extends Omit<BadgeOptions, "now" | "method" | "path"> {
  /** O relogio do servidor sob teste, em milissegundos; padrao: agora. */
  now?: () => number;
}

/**
 * O `fetch` do cliente de teste que carimba, em cada pedido, o cracha do auth para o metodo e o caminho dele, tirado do Bearer
 * que o pedido leva. Vale tanto para o `fetch` direto quanto para o transporte do SDK (`{ fetch }`).
 */
export function badgedFetch(options: BadgedFetchOptions = {}): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    const bearer = headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    for (const [name, value] of Object.entries(mcpBadge(bearer, { ...options, now: options.now?.(), method: init?.method ?? "GET", path: `${url.pathname}${url.search}` }))) {
      headers.set(name, value);
    }
    return fetch(input, { ...init, headers });
  };
}

/**
 * O auth de mentira na frente do MCP para quem fala com ele sem passar pelo `fetch` do teste (o cliente do worker, por exemplo):
 * escuta numa porta propria, carimba o cracha de cada pedido e o repassa. O MCP sob teste usa `testAuthKeys`.
 */
export async function startMcpBadgeProxy(target: string): Promise<{ url: string; close(): Promise<void> }> {
  const { createServer } = await import("node:http");
  const badged = badgedFetch();
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (name !== "host" && typeof value === "string") headers.set(name, value);
      }
      const body = Buffer.concat(chunks);
      badged(`${target}${request.url}`, { method: request.method, headers, ...(body.length > 0 ? { body } : {}) })
        .then(async (answer) => {
          response.writeHead(answer.status, Object.fromEntries(answer.headers));
          response.end(Buffer.from(await answer.arrayBuffer()));
        })
        .catch(() => response.destroy());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
