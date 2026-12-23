// Leitura dos manifestos de `ops/production` nos testes, sem biblioteca de YAML: os documentos separados por `---` e, dentro
// de um Deployment, os blocos de `initContainers` e `containers`. So o formato que os manifestos daqui usam.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

export const documentsOf = (file) => readFileSync(join(HERE, file), "utf8").split(/^---$/m);
export const documentOf = (file, kind, name) =>
  documentsOf(file).find((doc) => new RegExp(`^kind: ${kind}$`, "m").test(doc) && new RegExp(`^  name: ${name}$`, "m").test(doc)) ?? "";

/** Os blocos de uma lista de containers do pod (`initContainers` ou `containers`), sem os comentarios. */
function blocksOf(deployment, list) {
  const lines = deployment.split("\n").filter((line) => !line.trim().startsWith("#"));
  const start = lines.findIndex((line) => line === `      ${list}:`);
  if (start < 0) return [];
  const blocks = [];
  for (const line of lines.slice(start + 1)) {
    if (line.length > 0 && !line.startsWith("        ")) break;
    if (line.startsWith("        - name: ")) blocks.push([line]);
    else blocks.at(-1)?.push(line);
  }
  return blocks.map((block) => block.join("\n"));
}

/**
 * `{name, image, command, env, envFrom, raw}` de cada container; `env` so traz os valores literais (`{name: X, value: Y}`) e
 * `envFrom`, o que vem de um objeto inteiro (`{kind, name, optional}`).
 */
function containerOf(raw) {
  const command = raw.match(/^          command: (\[.*\])$/m)?.[1];
  return {
    name: raw.match(/- name: (\S+)/)[1],
    image: raw.match(/^          image: (\S+)$/m)?.[1],
    command: command === undefined ? undefined : JSON.parse(command),
    env: Object.fromEntries([...raw.matchAll(/^            - \{name: (\w+), value: ([^}]*?)\}$/gm)].map((match) => [match[1], match[2].replace(/^"|"$/g, "")])),
    envFrom: [...raw.matchAll(/^            - (secretRef|configMapRef): \{name: ([\w-]+)(, optional: true)?\}$/gm)].map(
      ([, kind, name, optional]) => ({ kind, name, optional: optional !== undefined }),
    ),
    raw,
  };
}

export const podOf = (file, name) => podFrom(documentOf(file, "Deployment", name));

/**
 * Os documentos de um manifesto como objetos, para os testes que precisam da estrutura (quem seleciona quem, o
 * `securityContext` de cada container). So o YAML que os manifestos daqui usam: mapas e listas por recuo e os de uma linha
 * (`{a: b}`, `[a, b]`). Sem blocos de texto (`|`), ancoras nem documentos aninhados.
 */
export function parseManifests(text) {
  return text
    .split(/^---$/m)
    .map((doc) => doc.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("#")))
    .filter((lines) => lines.length > 0)
    .map((lines) => parseBlock(lines.map((line) => ({ indent: line.length - line.trimStart().length, text: line.trim() })), { at: 0 }));
}

function parseBlock(lines, cursor) {
  const { indent, text } = lines[cursor.at];
  const list = text === "-" || text.startsWith("- ");
  const value = list ? [] : {};
  while (cursor.at < lines.length && lines[cursor.at].indent === indent) {
    const line = lines[cursor.at];
    if (list !== (line.text === "-" || line.text.startsWith("- "))) break;
    if (list) {
      const item = line.text.slice(2).trim();
      // `- chave: valor` abre um mapa que continua nas linhas seguintes, no recuo da chave.
      if (/^[\w./-]+:(\s|$)/.test(item)) {
        lines[cursor.at] = { indent: indent + 2, text: item };
        value.push(parseBlock(lines, cursor));
      } else {
        cursor.at += 1;
        value.push(parseValue(item));
      }
      continue;
    }
    const [, key, rest] = line.text.match(/^("[^"]*"|[^:]+):(?:\s+(.*))?$/) ?? [];
    if (key === undefined) throw new Error(`linha que o leitor de manifestos nao entende: ${line.text}`);
    cursor.at += 1;
    const next = lines[cursor.at];
    // Uma lista pode vir no mesmo recuo da chave dela.
    const nested = next && (next.indent > indent || (next.indent === indent && next.text.startsWith("- ")));
    value[key] = rest !== undefined && rest !== "" ? parseValue(rest) : nested ? parseBlock(lines, cursor) : null;
  }
  return value;
}

/** Um valor de uma linha: `{...}`, `[...]`, texto entre aspas ou solto. */
function parseValue(source) {
  let at = 0;
  const spaces = () => {
    while (source[at] === " ") at += 1;
  };
  const scalar = (stop) => {
    const quote = source[at];
    if (quote === '"' || quote === "'") {
      let out = "";
      for (at += 1; at < source.length; at += 1) {
        if (quote === "'" && source[at] === "'" && source[at + 1] === "'") at += 1;
        else if (quote === '"' && source[at] === "\\") at += 1;
        else if (source[at] === quote) break;
        out += source[at];
      }
      at += 1;
      return out;
    }
    const start = at;
    while (at < source.length && !stop.includes(source[at]) && !(source[at] === "#" && source[at - 1] === " ")) at += 1;
    const plain = source.slice(start, at).trim();
    if (plain === "true" || plain === "false") return plain === "true";
    return /^-?\d+$/.test(plain) ? Number(plain) : plain;
  };
  const value = (stop) => {
    spaces();
    const open = source[at];
    if (open !== "{" && open !== "[") return scalar(stop);
    const close = open === "{" ? "}" : "]";
    const out = open === "{" ? {} : [];
    at += 1;
    for (spaces(); source[at] !== close; spaces()) {
      if (at >= source.length) throw new Error(`valor sem fechar: ${source}`);
      if (open === "[") out.push(value(",]"));
      else {
        const key = scalar(":");
        at += 1;
        out[key] = value(",}");
      }
      spaces();
      if (source[at] === ",") at += 1;
    }
    at += 1;
    return out;
  };
  return value("");
}

/** Todos os containers (`initContainers` incluidos) de cada Deployment de um manifesto ja renderizado, por `deployment/container`. */
export function containersOfText(text) {
  return Object.fromEntries(
    text.split(/^---$/m)
      .filter((doc) => /^kind: Deployment$/m.test(doc))
      .flatMap((doc) => {
        const deployment = doc.match(/^  name: (\S+)$/m)[1];
        const pod = podFrom(doc);
        return [...pod.initContainers, ...pod.containers].map((container) => [`${deployment}/${container.name}`, container]);
      }),
  );
}

function podFrom(deployment) {
  return {
    deployment,
    initContainers: blocksOf(deployment, "initContainers").map(containerOf),
    containers: blocksOf(deployment, "containers").map(containerOf),
  };
}

/** O comando de uma sonda `exec` de um container, como o kubelet o roda. */
export function probeCommand(container, probe) {
  const block = container.raw.match(new RegExp(`^          ${probe}:\\n((?:            .*\\n?)+)`, "m"))?.[1] ?? "";
  const command = block.match(/^              command: (\[.*\])$/m)?.[1];
  if (command === undefined) return undefined;
  // A lista do YAML com aspas simples no terceiro item (o script do shell).
  const [, program, flag, script] = command.match(/^\["([^"]+)", "([^"]+)", '(.*)'\]$/);
  return [program, flag, script.replaceAll("''", "'")];
}

const LIB = readFileSync(join(HERE, "backup-lib.sh"), "utf8");
const libHeredoc = (fn) => LIB.match(new RegExp(`^${fn}\\(\\) \\{[\\s\\S]*?<<YAML\\n([\\s\\S]*?)\\nYAML\\n`, "m"))[1];

/** A politica que `isolate_memory_helpers` (backup-lib.sh) aplica no namespace do ai-memory antes de criar um auxiliar. */
export const memoryHelperPolicy = () => parseManifests(libHeredoc("isolate_memory_helpers"))[0];

/** O pod que `helper_pod_yaml` (backup-lib.sh, o molde do backup e da restauracao) gera para `args`, na ordem em que o script o chama. */
export function renderHelperPod([pod, namespace, label, container, image, pull, claim]) {
  const values = { pod, namespace, label, container, image, pull, claim, env: "" };
  return parseManifests(libHeredoc("helper_pod_yaml").replace(/\$(\w+)/g, (match, name) => values[name] ?? match))[0];
}

/**
 * Os pods auxiliares que um script de operacao cria: os do YAML que ele manda ao `kubectl apply` por heredoc e os que ele pede
 * ao molde `helper_pod_yaml`. Do molde, o que o script passa por variavel (o nome do pod, o namespace, a imagem) fica como texto.
 */
export const helperPods = (script) => [
  ...[...script.matchAll(/<<YAML[^\n]*\n([\s\S]*?)\nYAML\n/g)].flatMap((match) => parseManifests(match[1])),
  ...[...script.matchAll(/^\s*helper_pod_yaml (.*)$/gm)].map(([, call]) =>
    renderHelperPod((call.split("|")[0].match(/"[^"]*"|[^\s\\]+/g) ?? []).map((token) => token.replace(/^"|"$/g, ""))),
  ),
];
