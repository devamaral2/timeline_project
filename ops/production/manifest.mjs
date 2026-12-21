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

/** `{name, image, command, env, raw}` de cada container; `env` so traz os valores literais (`{name: X, value: Y}`). */
function containerOf(raw) {
  const command = raw.match(/^          command: (\[.*\])$/m)?.[1];
  return {
    name: raw.match(/- name: (\S+)/)[1],
    image: raw.match(/^          image: (\S+)$/m)?.[1],
    command: command === undefined ? undefined : JSON.parse(command),
    env: Object.fromEntries([...raw.matchAll(/^            - \{name: (\w+), value: ([^}]*?)\}$/gm)].map((match) => [match[1], match[2].replace(/^"|"$/g, "")])),
    raw,
  };
}

export function podOf(file, name) {
  const deployment = documentOf(file, "Deployment", name);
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
