/**
 * Que programas um comando do terminal roda, para a lista que a pessoa liberou no agente (ADR 0096). Le o comando como o bash o
 * leria e, no que nao da para saber so lendo (um nome que vem de variavel, crase, funcao, `case`), recusa em vez de adivinhar: a
 * trava de comando destrutivo do box procura o que conhece, esta so deixa passar o que entende.
 *
 * E um limite de uso, e nao uma barreira contra quem quer burlar: `python3`, `npm` ou `git` liberados rodam outros programas por
 * dentro, e nada aqui os ve.
 */

/** O comando nao pode ser conferido so pela leitura. */
class UnreadableCommandError extends Error {}

/** Comandos do proprio shell que nao rodam programa nem mudam o que um nome quer dizer: valem com qualquer lista. */
const HARMLESS_BUILTINS: ReadonlySet<string> = new Set([
  "cd", "pwd", "echo", "printf", "true", "false", ":", "test", "[", "[[", "exit", "return", "break", "continue", "shift", "wait", "set", "unset", "export", "type", "umask",
]);

/** Palavras que abrem ou seguem um bloco: depois delas vem outro comando. */
const LEADING_KEYWORDS: ReadonlySet<string> = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{"]);
/** Palavras que fecham um bloco: sozinhas, nao rodam nada. */
const CLOSING_KEYWORDS: ReadonlySet<string> = new Set(["fi", "done", "}"]);
/** O que o leitor nao acompanha. */
const UNREAD_KEYWORDS: ReadonlySet<string> = new Set(["case", "esac", "select", "function", "coproc"]);

const SHELLS: ReadonlySet<string> = new Set(["bash", "sh", "zsh", "dash"]);
const SYSTEM_FOLDERS: ReadonlySet<string> = new Set(["/bin", "/usr/bin", "/usr/local/bin", "/sbin", "/usr/sbin"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const REDIRECTION = /^(?:\d*(?:<<<|<<-|<<|<>|<&|>>|>&|>\||<(?!\()|>(?!\())|&>>|&>)/;
const MAX_DEPTH = 8;

/** Uma palavra do comando. */
interface Word {
  /** O texto sem aspas, ou `undefined` quando o shell ainda o troca (variavel, `*`, substituicao). */
  text: string | undefined;
  /** Sem aspas nem barra: so assim `if` e palavra do shell. */
  plain: boolean;
  /** Comeca com `NOME=` fora de aspas: uma atribuicao, qualquer que seja o valor. */
  assignment: boolean;
}

/** As opcoes que um programa que chama outro aceita antes do nome dele. */
interface KnownOptions {
  flags?: readonly string[];
  /** As que levam o valor na palavra seguinte. */
  valued?: readonly string[];
  flag?: RegExp;
  /** Quantas palavras vem entre as opcoes e o programa (o prazo do `timeout`). */
  positional?: number;
}

function unreadable(what: string): never {
  throw new UnreadableCommandError(what);
}

/** Quem so chama outro programa, com as opcoes que o leitor conhece de cada um. */
const WRAPPERS: ReadonlyMap<string, KnownOptions> = new Map([
  ["command", {}],
  ["exec", {}],
  ["builtin", {}],
  ["nohup", {}],
  ["time", { flags: ["-p"] }],
  ["nice", { valued: ["-n"], flag: /^-n?-?\d+$/ }],
  ["env", { flags: ["-i", "-"], valued: ["-u"], flag: ASSIGNMENT }],
  ["timeout", { flags: ["--preserve-status", "--foreground", "-v"], valued: ["-k", "-s"], flag: /^--(?:signal|kill-after)=/, positional: 1 }],
]);

class Reader {
  private at = 0;
  readonly programs: string[] = [];
  /** Os `<<FIM` da linha, que so sao lidos depois da quebra. */
  private heredocs: { end: string; quoted: boolean; tabs: boolean }[] = [];

  constructor(
    private readonly source: string,
    private readonly depth: number,
  ) {
    if (depth > MAX_DEPTH) unreadable("comandos demais um dentro do outro");
  }

  /** Le ate o fim do texto ou, com `closing`, ate o `)` que fecha a substituicao ou o grupo. */
  list(closing = false): void {
    let words: Word[] = [];
    let test = false;
    const finish = () => {
      this.command(words);
      words = [];
      test = false;
    };
    for (;;) {
      this.skipBlanks();
      const char = this.source[this.at];
      if (char === undefined) {
        if (closing) unreadable("parêntese aberto");
        if (this.heredocs.length > 0) unreadable("<< sem fim");
        finish();
        return;
      }
      if (char === "\n") {
        this.at += 1;
        this.readHeredocs();
        finish();
      } else if (char === "#") {
        while (this.at < this.source.length && this.source[this.at] !== "\n") this.at += 1;
      } else if (this.redirection()) {
        // O alvo ja foi lido: nao e programa nem argumento.
      } else if (char === ")") {
        if (!closing) unreadable("parêntese sem abertura");
        this.at += 1;
        finish();
        return;
      } else if (char === "(") {
        const opensGroup = words.every((word) => word.plain && LEADING_KEYWORDS.has(word.text ?? ""));
        if (this.source[this.at + 1] === "(" || !opensGroup) unreadable("função ou conta com parênteses");
        this.at += 1;
        this.list(true);
        words = [];
      } else if (char === ";" || char === "&" || char === "|") {
        const two = this.source.slice(this.at, this.at + 2);
        if (two === ";;" || two === ";&") unreadable("case");
        this.at += two === "&&" || two === "||" || two === "|&" ? 2 : 1;
        // Dentro de `[[ ... ]]` o `&&` e o `||` juntam condicoes, e nao comandos.
        if (!(test && (two === "&&" || two === "||"))) finish();
      } else {
        const word = this.word();
        words.push(word);
        if (word.plain && word.text === "[[") test = true;
        if (word.plain && word.text === "]]") test = false;
      }
    }
  }

  private skipBlanks(): void {
    for (;;) {
      const char = this.source[this.at];
      if (char === " " || char === "\t" || char === "\r") this.at += 1;
      else if (char === "\\" && this.source[this.at + 1] === "\n") this.at += 2;
      else return;
    }
  }

  /** `>`, `2>&1`, `<`, `<<<`, `<<FIM`, `&>`: consome o operador e o alvo. */
  private redirection(): boolean {
    const match = REDIRECTION.exec(this.source.slice(this.at, this.at + 16));
    if (!match) return false;
    this.at += match[0].length;
    this.skipBlanks();
    const start = this.at;
    const target = this.word();
    const operator = match[0].replace(/^\d+/, "");
    if (operator === "<<" || operator === "<<-") {
      const quoted = /['"\\]/.test(this.source.slice(start, this.at));
      this.heredocs.push({ end: target.text ?? unreadable("<<"), quoted, tabs: operator === "<<-" });
    }
    return true;
  }

  private readHeredocs(): void {
    for (const { end, quoted, tabs } of this.heredocs.splice(0)) {
      let closed = false;
      while (!closed && this.at < this.source.length) {
        const next = this.source.indexOf("\n", this.at);
        const stop = next < 0 ? this.source.length : next;
        const line = this.source.slice(this.at, stop);
        this.at = Math.min(stop + 1, this.source.length);
        closed = (tabs ? line.replace(/^\t+/, "") : line) === end;
        // Sem aspas na marca, o shell ainda roda as substituicoes do texto.
        if (!closed && !quoted && /`|\$\(|\$\{/.test(line)) unreadable("substituição dentro de <<");
      }
      if (!closed) unreadable("<< sem fim");
    }
  }

  private word(): Word {
    const start = this.at;
    let text: string | undefined = "";
    let plain = true;
    const add = (piece: string) => {
      if (text !== undefined) text += piece;
    };
    for (;;) {
      const char = this.source[this.at];
      const next = this.source[this.at + 1];
      if (char === undefined || /[\s;&|)]/.test(char)) break;
      if (char === "<" || char === ">") {
        if (next !== "(") break;
        this.at += 2;
        this.list(true);
        text = undefined;
      } else if (char === "(") unreadable("função ou lista");
      else if (char === "`") unreadable("crase");
      else if (char === "'") {
        const close = this.source.indexOf("'", this.at + 1);
        if (close < 0) unreadable("aspas abertas");
        add(this.source.slice(this.at + 1, close));
        this.at = close + 1;
        plain = false;
      } else if (char === '"') {
        const quoted = this.doubleQuoted();
        if (quoted === undefined) text = undefined;
        else add(quoted);
        plain = false;
      } else if (char === "\\") {
        if (next === undefined) unreadable("barra no fim");
        if (next !== "\n") add(next);
        this.at += 2;
        plain = false;
      } else if (char === "$" && (next === "'" || next === '"')) unreadable("$ antes de aspas");
      else if (char === "$" && this.expansion()) text = undefined;
      else if (char === "{" && next === "}") {
        // O `{}` do `find` e do `xargs` fica como esta.
        add("{}");
        this.at += 2;
      } else if (/[*?[\]~{]/.test(char)) {
        // Sozinhos sao do proprio shell (o teste e o bloco); no resto, um padrao que ele ainda expande.
        const own = /^(?:\[\[?|\]\]?|\{)(?=[\s;&|)]|$)/.exec(this.source.slice(this.at, this.at + 3));
        if (own && this.at === start) add(own[0]);
        else text = undefined;
        this.at += own && this.at === start ? own[0].length : 1;
      } else {
        add(char);
        this.at += 1;
      }
    }
    if (this.at === start) unreadable("um sinal fora do lugar");
    return { text, plain, assignment: ASSIGNMENT.test(this.source.slice(start, this.at)) };
  }

  /** O texto entre aspas duplas; `undefined` quando o shell ainda troca algo nele. */
  private doubleQuoted(): string | undefined {
    let text: string | undefined = "";
    this.at += 1;
    for (;;) {
      const char = this.source[this.at];
      if (char === undefined) unreadable("aspas abertas");
      if (char === '"') break;
      if (char === "`") unreadable("crase");
      if (char === "$" && this.expansion()) {
        text = undefined;
        continue;
      }
      const escaped = char === "\\" ? this.source[this.at + 1] : undefined;
      if (escaped === undefined) {
        if (text !== undefined) text += char;
        this.at += 1;
        continue;
      }
      if (text !== undefined && escaped !== "\n") text += /["\\$`]/.test(escaped) ? escaped : `\\${escaped}`;
      this.at += 2;
    }
    this.at += 1;
    return text;
  }

  /** Consome `$nome`, `${...}`, `$(...)` ou `$((...))`; `false` quando o `$` e so um `$`. */
  private expansion(): boolean {
    const rest = this.source.slice(this.at);
    if (rest.startsWith("$((")) {
      const close = rest.indexOf("))");
      if (close < 0 || /`|\$\(|\$\{/.test(rest.slice(3, close))) unreadable("conta com substituição");
      this.at += close + 2;
      return true;
    }
    if (rest.startsWith("$(")) {
      const inner = new Reader(this.source, this.depth + 1);
      inner.at = this.at + 2;
      inner.list(true);
      this.programs.push(...inner.programs);
      this.at = inner.at;
      return true;
    }
    if (rest.startsWith("${")) {
      const close = rest.indexOf("}");
      // `${x@P}` e `${!x}` rodam ou apontam para outro texto.
      if (close < 0 || /[`$!@]/.test(rest.slice(2, close))) unreadable("uma variável montada");
      this.at += close + 1;
      return true;
    }
    const name = /^\$(?:[A-Za-z_][A-Za-z0-9_]*|[0-9?$#@*!_-])/.exec(rest);
    if (!name) return false;
    this.at += name[0].length;
    return true;
  }

  /** Um comando simples: tira o que o shell le antes do programa. */
  private command(words: readonly Word[]): void {
    let start = 0;
    for (; start < words.length; start++) {
      const { text, plain, assignment } = words[start] as Word;
      if (assignment) continue;
      if (!plain || text === undefined) break;
      if (UNREAD_KEYWORDS.has(text)) unreadable(text);
      // O que o `for` percorre e dado; o corpo vem depois do `do`.
      if (text === "for" || (CLOSING_KEYWORDS.has(text) && start === words.length - 1)) return;
      if (!LEADING_KEYWORDS.has(text)) break;
    }
    this.run(words.slice(start));
  }

  private run(words: readonly Word[]): void {
    const [first, ...args] = words;
    if (!first) return;
    const written = first.text ?? unreadable("o nome do programa vem de uma variável ou de um padrão");
    const slash = written.lastIndexOf("/");
    const name = slash > 0 && SYSTEM_FOLDERS.has(written.slice(0, slash)) ? written.slice(slash + 1) : written;
    if (HARMLESS_BUILTINS.has(name)) return;
    // Quem so chama outro programa nao precisa estar na lista: o que conta e o que ele chama.
    if (name === "eval") {
      this.text(args);
      return;
    }
    if (name === "command" && (args[0]?.text === "-v" || args[0]?.text === "-V")) return;
    const wrapper = WRAPPERS.get(name);
    if (wrapper) {
      this.wrapped(args, wrapper);
      return;
    }
    this.programs.push(name);
    if (SHELLS.has(name)) this.shell(args);
    else if (name === "xargs") {
      this.wrapped(args, {
        flags: ["-0", "-r", "-t", "-x", "--null", "--no-run-if-empty", "--verbose"],
        valued: ["-n", "-P", "-I", "-L", "-d", "-s", "-a", "-E"],
        flag: /^-[nPILdsaE]./,
      });
    } else if (name === "find") this.find(args);
  }

  /** O comando que outro programa roda, depois das opcoes que ele conhece. Uma opcao desconhecida pode levar um valor: recusa. */
  private wrapped(args: readonly Word[], { flags = [], valued = [], flag, positional = 0 }: KnownOptions): void {
    let at = 0;
    for (; at < args.length; at++) {
      const text = args[at]?.text;
      if (text === undefined) break;
      if (valued.includes(text)) {
        at += 1;
        continue;
      }
      if (flags.includes(text) || flag?.test(text)) continue;
      if (text.startsWith("-")) unreadable(`a opção ${text}`);
      break;
    }
    this.run(args.slice(at + positional));
  }

  /** O shell chamado por nome: com `-c`, o texto e outro comando; sem ele, um arquivo, que so a lista (o proprio shell) libera. */
  private shell(args: readonly Word[]): void {
    for (const [index, { text }] of args.entries()) {
      if (text === undefined) unreadable("um comando montado com variáveis");
      if (!text.startsWith("-")) return;
      if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(text)) {
        this.text(args.slice(index + 1, index + 2));
        return;
      }
    }
  }

  private find(args: readonly Word[]): void {
    for (const [index, { text }] of args.entries()) {
      if (text === undefined || !/^-(?:exec|execdir|ok|okdir)$/.test(text)) continue;
      const end = args.findIndex((other, position) => position > index && (other.text === ";" || other.text === "+"));
      this.run(args.slice(index + 1, end < 0 ? undefined : end));
    }
  }

  /** O texto que o shell le como outro comando (`bash -c`, `eval`). */
  private text(args: readonly Word[]): void {
    const parts = args.map(({ text }) => text ?? unreadable("um comando montado com variáveis"));
    const inner = new Reader(parts.join(" "), this.depth + 1);
    inner.list();
    this.programs.push(...inner.programs);
  }
}

/** Os programas que o comando roda, ou por que nao da para saber. */
export function programsOf(command: string): { programs: string[] } | { unreadable: string } {
  try {
    const reader = new Reader(command, 0);
    reader.list();
    return { programs: [...new Set(reader.programs)] };
  } catch (error) {
    if (error instanceof UnreadableCommandError) return { unreadable: error.message };
    throw error;
  }
}

const listed = (allowed: readonly string[]) => (allowed.length > 0 ? allowed.join(", ") : "nenhum");

/** O que o modelo le quando a pessoa nao liberou um programa. */
export function refusedPrograms(programs: readonly string[], allowed: readonly string[]): string | undefined {
  const refused = programs.filter((program) => !allowed.includes(program));
  if (refused.length === 0) return undefined;
  return `Recusado: a pessoa não liberou ${refused.join(", ")} para este agente. Liberados: ${listed(allowed)}. Não tente contornar: se o pedido precisa disso, diga a ela.`;
}

/** Por que o comando nao roda com a lista da pessoa; `undefined` quando pode. */
export function programRefusal(command: string, allowed: readonly string[]): string | undefined {
  const read = programsOf(command);
  if ("programs" in read) return refusedPrograms(read.programs, allowed);
  return `Recusado: este agente só roda os programas que a pessoa liberou, e não deu para saber quais este comando roda (${read.unreadable}). Escreva um comando mais simples. Liberados: ${listed(allowed)}.`;
}
