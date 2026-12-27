import { z } from "zod";

/**
 * O endereço dos avisos da política de conteúdo (`app/api/csp-report`). Quem escreve aqui é o navegador, sem sessão, então
 * qualquer um pode escrever: aceita só os dois formatos dos navegadores, e o log leva só o que ajuda a achar o que foi
 * bloqueado, sem query, sem o trecho do script, sem referrer, sem agente e com os ids do endereço mascarados. Há teto de
 * tamanho e de quantidade por minuto, por endereço e no total (em memória, por processo do web).
 */

/** O que os dois formatos têm em comum, com os nomes de um deles. */
interface Violation {
  directive: unknown;
  disposition: unknown;
  blocked: unknown;
  page: unknown;
  source: unknown;
  line: unknown;
  column: unknown;
}

const MAX_BODY_BYTES = 32 * 1024;
const WINDOW_MS = 60_000;
/** Contam os pedidos e cada aviso a mais de uma lista. */
const PER_ADDRESS = 30;
const IN_TOTAL = 300;
const PER_REQUEST = 10;

const legacyReport = z.object({ "csp-report": z.record(z.string(), z.unknown()) });
const modernReports = z.array(z.object({ type: z.unknown(), body: z.unknown() }));
const modernBody = z.record(z.string(), z.unknown());

const FORMATS: Record<string, (payload: unknown) => Violation[] | null> = {
  // `report-uri`: um aviso por pedido, com hífen nos nomes.
  "application/csp-report": (payload) => {
    const parsed = legacyReport.safeParse(payload);
    if (!parsed.success) return null;
    const report = parsed.data["csp-report"];
    return [
      {
        directive: report["effective-directive"] ?? report["violated-directive"],
        disposition: report.disposition,
        blocked: report["blocked-uri"],
        page: report["document-uri"],
        source: report["source-file"],
        line: report["line-number"],
        column: report["column-number"],
      },
    ];
  },
  // `report-to` (Reporting API): uma lista, que pode trazer avisos de outros assuntos.
  "application/reports+json": (payload) => {
    const parsed = modernReports.safeParse(payload);
    if (!parsed.success) return null;
    return parsed.data
      .filter((report) => report.type === "csp-violation")
      .map((report) => {
        const body = modernBody.safeParse(report.body).data ?? {};
        return {
          directive: body.effectiveDirective,
          disposition: body.disposition,
          blocked: body.blockedURL,
          page: body.documentURL,
          source: body.sourceFile,
          line: body.lineNumber,
          column: body.columnNumber,
        };
      });
  },
};

const DIRECTIVES = [
  "base-uri",
  "connect-src",
  "default-src",
  "font-src",
  "form-action",
  "frame-ancestors",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "object-src",
  "script-src",
  "script-src-attr",
  "script-src-elem",
  "style-src",
  "style-src-attr",
  "style-src-elem",
  "worker-src",
];

/** O que o navegador escreve no lugar do endereço quando o bloqueado não tem um. */
const KEYWORDS = ["inline", "eval", "wasm-eval", "data", "blob", "trusted-types-policy", "trusted-types-sink"];

/** Os trechos de endereço que são telas do app. Todo o resto (pessoa, nota, tarefa, projeto, execução) vira `:id`. */
const SCREENS = new Set([
  ...["compartilhado", "convites", "aceitar", "assistente", "chaves-de-acesso", "computador", "conexoes", "execucoes"],
  ...["agendadas", "threads", "conversa", "nova", "editar", "notas", "projetos", "provedores", "repositorios", "tarefas", "vault"],
]);

function parseUrl(value: unknown): URL | null {
  return typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
}

/** De um endereço bloqueado, só a origem (o caminho de outro site pode carregar dado); de `data:` e afins, só o esquema. */
function originOf(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  if (KEYWORDS.includes(value)) return value;
  const url = parseUrl(value);
  if (!url) return "desconhecido";
  return url.origin === "null" ? url.protocol.slice(0, 20) : url.origin.slice(0, 100);
}

function screenOf(value: unknown): string {
  const url = parseUrl(value);
  if (!url) return "desconhecida";
  const segments = url.pathname.split("/").filter(Boolean).slice(0, 8);
  return `/${segments.map((segment) => (SCREENS.has(segment) ? segment : ":id")).join("/")}`;
}

/** Os arquivos do build dizem onde o script está; o resto (inclusive a própria página) fica só na origem. */
function sourceOf(value: unknown): string | undefined {
  const url = parseUrl(value);
  return url?.pathname.startsWith("/_next/static/") ? url.pathname.slice(0, 200) : originOf(value);
}

const positionOf = (value: unknown): number | undefined => (Number.isSafeInteger(value) ? (value as number) : undefined);

/** A linha do log, ou `null` quando o aviso não diz qual regra foi. */
function describeViolation(violation: Violation): Record<string, unknown> | null {
  const directive = typeof violation.directive === "string" ? violation.directive.split(" ")[0] : "";
  if (!DIRECTIVES.includes(directive)) return null;
  return {
    directive,
    disposition: violation.disposition === "report" ? "report" : "enforce",
    blocked: originOf(violation.blocked),
    page: screenOf(violation.page),
    source: sourceOf(violation.source),
    line: positionOf(violation.line),
    column: positionOf(violation.column),
  };
}

const answer = (status: number, headers?: Record<string, string>): Response => new Response(null, { status, headers });

/**
 * Quem chamou, como no auth (ADR 0083): o `cf-connecting-ip` que a Cloudflare escreve, e IPv6 pela rede /64. Sem ele, todos
 * dividem um limite só.
 */
function addressOf(headers: Headers): string {
  const address = headers.get("cf-connecting-ip")?.trim().toLowerCase();
  if (!address || address.length > 45) return "sem-endereco";
  if (!address.includes(":") || address.includes(".")) return address;
  const [head, tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...zeros, ...right].slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":");
}

/** Uma janela fixa: ao fim dela tudo zera. O mapa não passa do teto total, porque só entra quem foi aceito. */
function createQuota(now: () => number) {
  let start = now();
  let total = 0;
  const byAddress = new Map<string, number>();
  return {
    take(address: string): boolean {
      if (now() - start >= WINDOW_MS) {
        start = now();
        total = 0;
        byAddress.clear();
      }
      const used = byAddress.get(address) ?? 0;
      if (total >= IN_TOTAL || used >= PER_ADDRESS) return false;
      total += 1;
      byAddress.set(address, used + 1);
      return true;
    },
    secondsLeft: () => Math.ceil((start + WINDOW_MS - now()) / 1000),
  };
}

/** O corpo até o teto, ou `null`: o tamanho declarado não é garantia, então conta o que chega e para de ler. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function cspReportHandler({ log = console.warn, now = Date.now }: { log?: (line: string) => void; now?: () => number } = {}): (
  request: Request,
) => Promise<Response> {
  const quota = createQuota(now);
  return async (request) => {
    const address = addressOf(request.headers);
    const overQuota = () => answer(429, { "retry-after": String(quota.secondsLeft()) });
    if (!quota.take(address)) return overQuota();
    // `hasOwn`: `constructor` e `__proto__` existem em todo objeto e nao sao formatos.
    const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const read = Object.hasOwn(FORMATS, type) ? FORMATS[type] : undefined;
    if (!read) return answer(415);
    const body = await readBody(request);
    if (body === null) return answer(413);
    const violations = read(parseJson(body));
    if (!violations) return answer(400);
    const described = violations.map(describeViolation).filter((violation) => violation !== null);
    if (violations.length && !described.length) return answer(400);
    // O pedido já pagou o primeiro aviso; cada um a mais de uma lista paga o seu.
    for (const [index, violation] of described.slice(0, PER_REQUEST).entries()) {
      if (index > 0 && !quota.take(address)) break;
      log(`[csp] ${JSON.stringify(violation)}`);
    }
    return answer(204);
  };
}
