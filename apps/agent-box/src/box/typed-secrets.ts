import type { ToolContent } from "../workspace/tool";

/**
 * As senhas que a pessoa digitou no computador (ADR 0065), so em memoria: saem de todo texto que uma ferramenta devolve, antes de ir
 * ao agente e ao diario. Um valor curto demais nao entra, para nao apagar metade de cada resposta.
 */

const MIN_LENGTH = 3;
const MAX_VALUES = 50;
export const HIDDEN = "••••";

export class TypedSecrets {
  private values: string[] = [];

  add(found: readonly string[]): void {
    for (const value of found) if (value.length >= MIN_LENGTH && !this.values.includes(value)) this.values.push(value);
    this.values = this.values.slice(-MAX_VALUES);
  }

  get empty(): boolean {
    return this.values.length === 0;
  }

  mask(content: ToolContent[]): ToolContent[] {
    if (this.empty) return content;
    return content.map((block) => (block.type === "text" ? { ...block, text: this.text(block.text) } : block));
  }

  private text(text: string): string {
    let masked = text;
    // Do maior para o menor: um valor que contem outro sai inteiro. A leitura da pagina pode trazer o valor com escapes.
    for (const value of [...this.values].sort((a, b) => b.length - a.length)) {
      for (const form of [value, JSON.stringify(value).slice(1, -1)]) masked = masked.replaceAll(form, HIDDEN);
    }
    return masked;
  }
}
