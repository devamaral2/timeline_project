import { inspect } from "node:util";

export interface LogSink {
  warn(message: string): void;
  error(message: string, trace?: string): void;
}

/** O que mascara uma linha de registro (a `SecretMask`). */
export interface LogMask {
  text(value: string): string;
  error<E>(error: E): E;
  deep<T>(value: T): T;
}

const logMasks = new Set<LogMask>();

/** Uma mascara por padroes (a de `@repo/sanitizer`, que este pacote nao importa): troca o que tem formato de segredo num texto. */
export type LogPattern = (text: string) => string;

const logPatterns = new Set<LogPattern>();

/** Como `maskLogs`, para os padroes: passa depois das mascaras por valor exato. A mesma funcao ligada duas vezes vale uma. */
export function maskLogPatterns(pattern: LogPattern): () => void {
  logPatterns.add(pattern);
  return () => {
    logPatterns.delete(pattern);
  };
}

/** Um argumento de log com o padrao: o que nao e texto e conferido como o console o imprimiria, e o objeto de quem chamou nao muda. */
function patterned(pattern: LogPattern, item: unknown): unknown {
  if (typeof item === "string") return pattern(item);
  if (typeof item !== "object" || item === null) return item;
  // Sem quebrar linha: um texto longo partido em pedacos esconderia do padrao o que atravessa dois deles.
  const printed = inspect(item, { breakLength: Number.POSITIVE_INFINITY });
  const masked = pattern(printed);
  return masked === printed ? item : masked;
}

/**
 * Enquanto ligada, a mascara passa em toda linha que um `Logger` escreve, de qualquer parte do processo (uma chave carregada nao
 * aparece em registro nenhum). Devolve quem a desliga.
 */
export function maskLogs(mask: LogMask): () => void {
  logMasks.add(mask);
  return () => {
    logMasks.delete(mask);
  };
}

/**
 * Logger da aplicacao, sem o Nest. Mantem os mesmos niveis e canais do
 * ConsoleLogger que usavamos: `log` no stdout; `warn` e `error` no stderr.
 * O contexto entre colchetes e o nome do componente, como antes.
 */
export class Logger implements LogSink {
  constructor(private readonly context?: string) {}

  log(message: unknown, ...rest: unknown[]): void {
    this.write(console.log, this.line(message), rest);
  }

  warn(message: unknown, ...rest: unknown[]): void {
    this.write(console.warn, this.line(message), rest);
  }

  error(message: unknown, ...rest: unknown[]): void {
    this.write(console.error, this.line(message), rest);
  }

  debug(message: unknown, ...rest: unknown[]): void {
    this.write(console.debug, this.line(message), rest);
  }

  verbose(message: unknown, ...rest: unknown[]): void {
    this.write(console.debug, this.line(message), rest);
  }

  fatal(message: unknown, ...rest: unknown[]): void {
    this.write(console.error, this.line(message), rest);
  }

  private line(message: unknown): string {
    const text = typeof message === "string" ? message : String(message);
    return this.context ? `[${this.context}] ${text}` : text;
  }

  private write(channel: (...data: unknown[]) => void, message: string, rest: unknown[]): void {
    let line = message;
    let extra = rest;
    for (const mask of logMasks) {
      line = mask.text(line);
      extra = extra.map((item) => (item instanceof Error ? mask.error(item) : mask.deep(item)));
    }
    for (const pattern of logPatterns) {
      line = pattern(line);
      extra = extra.map((item) => patterned(pattern, item));
    }
    channel(line, ...extra);
  }
}
