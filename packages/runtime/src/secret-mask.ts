/**
 * A mascara pelo **valor exato** (spec #435): todo trecho igual a um segredo carregado vira `SECRET_PLACEHOLDER`. E outra coisa
 * que a mascara por padroes de `@repo/sanitizer`: aqui quem chama ja tem o valor. Sem rede, sem banco, sem dependencia.
 */

export const SECRET_PLACEHOLDER = "[chave oculta]";

/** Um valor mais curto que isto nao e um segredo: mascara-lo comeria texto comum. */
const MIN_SECRET_LENGTH = 8;

export class SecretMask {
  /** As formas a procurar, da mais longa a mais curta: a que contem outra sai inteira. */
  private forms: string[] = [];

  /** Passa a mascarar o valor, tambem na forma em que ele aparece dentro de um JSON. */
  add(secret: string): void {
    if (secret.length < MIN_SECRET_LENGTH) return;
    const found = new Set(this.forms);
    found.add(secret);
    found.add(JSON.stringify(secret).slice(1, -1));
    this.forms = [...found].sort((a, b) => b.length - a.length);
  }

  /** Esquece os valores: depois disto nada mais e mascarado. */
  clear(): void {
    this.forms = [];
  }

  get empty(): boolean {
    return this.forms.length === 0;
  }

  text(value: string): string {
    let masked = value;
    for (const form of this.forms) {
      if (masked.includes(form)) masked = masked.split(form).join(SECRET_PLACEHOLDER);
    }
    return masked;
  }

  /**
   * Quantos caracteres do fim de `value` podem ser o comeco de um segredo ainda incompleto. Quem grava um texto que chega em
   * pedacos segura esse rabo ate o pedaco seguinte: assim o segredo partido sai mascarado.
   */
  holdback(value: string): number {
    let held = 0;
    for (const form of this.forms) {
      for (let length = Math.min(form.length - 1, value.length); length > held; length -= 1) {
        if (form.startsWith(value.slice(value.length - length))) {
          held = length;
          break;
        }
      }
    }
    return held;
  }

  /**
   * A copia de `value` com cada texto mascarado, em qualquer profundidade (tambem o nome das propriedades). Sem segredo
   * carregado devolve o proprio valor.
   */
  deep<T>(value: T): T {
    if (this.empty) return value;
    const seen = new Map<object, unknown>();
    const visit = (item: unknown): unknown => {
      if (typeof item === "string") return this.text(item);
      if (item instanceof Error) return this.error(item);
      if (typeof item !== "object" || item === null) return item;
      const done = seen.get(item);
      if (done !== undefined) return done;
      if (Array.isArray(item)) {
        const copy: unknown[] = [];
        seen.set(item, copy);
        for (const entry of item) copy.push(visit(entry));
        return copy;
      }
      // Data e bytes nao guardam texto. O resto vai como o JSON o veria: e assim que ele chega ao banco e ao registro.
      if (item instanceof Date || ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return item;
      if ("toJSON" in item && typeof item.toJSON === "function") return visit(item.toJSON());
      const copy: Record<string, unknown> = {};
      seen.set(item, copy);
      for (const [key, entry] of Object.entries(item)) copy[this.text(key)] = visit(entry);
      return copy;
    };
    return visit(value) as T;
  }

  /**
   * Mascara o erro **no proprio objeto** (mensagem, pilha, causa e propriedades), para quem o trata por `instanceof` continuar
   * reconhecendo a classe.
   */
  error<E>(error: E): E {
    if (this.empty) return error;
    if (typeof error === "string") return this.text(error) as E;
    if (!(error instanceof Error)) return this.deep(error);
    const seen = new Set<object>();
    const scrub = (target: object): void => {
      if (seen.has(target)) return;
      seen.add(target);
      const names = new Set([...Object.getOwnPropertyNames(target), "message", "stack", "cause"]);
      const record = target as Record<string, unknown>;
      for (const name of names) {
        const value = record[name];
        if (typeof value === "string") {
          const masked = this.text(value);
          // Definir, e nao atribuir: `message` e `stack` de alguns erros so tem leitor.
          if (masked !== value) Object.defineProperty(target, name, { value: masked, configurable: true, writable: true });
        } else if (value instanceof Error || (typeof value === "object" && value !== null)) {
          scrub(value);
        }
      }
    };
    scrub(error);
    return error;
  }
}
