import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Finding } from "./doctor";
import { isText, lstatOrNull, posix, reason } from "./util";
import { isYamlObject, parseYamlLite, type YamlObject, type YamlValue } from "./yaml-lite";

/**
 * Os catálogos compartilhados de infraestrutura, lidos **só** para conferir o contrato:
 * `.agents/mcp/**\/*.yaml` (servidores e como a credencial entra) e
 * `.agents/plugins/manifest.yaml` com os `.example.yaml` que ele referencia.
 *
 * Duas regras mandam no relatório:
 * 1. nada aqui escreve (o `doctor` não corrige catálogo);
 * 2. nenhum valor lido aparece no achado. O `target` é caminho e chave, o `detail` é a
 *    regra quebrada — quando o problema é uma credencial literal, o valor não é citado,
 *    justamente porque o relatório vai para log de CI.
 *
 * O que o `doctor` lê é só o que está versionado. Diretório que o `.gitignore` reserva
 * para estado local (`.agents/mcp/local/`, `.agents/plugins/local/`) pode guardar
 * credencial de verdade e nunca entra no relatório: o gate não pode depender do disco de
 * uma máquina, e a regra "todos os checkouts respondem igual" vale aqui também.
 */
export const MCP_DIRECTORY = ".agents/mcp";
export const PLUGINS_DIRECTORY = ".agents/plugins";
export const PLUGINS_MANIFEST = `${PLUGINS_DIRECTORY}/manifest.yaml`;

/** Os transportes que o contrato de MCP reconhece. */
const TRANSPORTS = ["http", "sse", "stdio"] as const;

/** Nome de variável de ambiente: é assim que uma credencial entra no contrato. */
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * Valores que documentam "aqui vai uma credencial, nunca uma de verdade" — os exemplos
 * do repositório usam `never-committed`, e um placeholder não é vazamento.
 */
const PLACEHOLDERS = new Set(["", "never-committed", "never", "none", "null", "redacted", "placeholder"]);

/**
 * Valores de política: uma chave pode falar de credencial sem guardar uma (`privacy.sanitize-secrets: required`).
 * Só o que não é placeholder nem política é tratado como valor literal.
 */
const POLICY_VALUES = new Set([
  "",
  "required",
  "optional",
  "forbidden",
  "prohibited",
  "enabled",
  "disabled",
  "true",
  "false",
]);

/** Chaves cujo conteúdo é credencial (e por isso nunca entra no relatório). */
const CREDENTIAL_KEY = /token|secret|password|passwd|api[-_]?key|credential|cookie|authorization|bearer/i;

/** Formas de credencial que não podem aparecer num arquivo versionado. */
const SECRET_VALUE = [
  /^(gh[pousr]_|github_pat_)/,
  /^xox[baprs]-/,
  /^sk-[A-Za-z0-9]/,
  /^AKIA[0-9A-Z]{16}$/,
  /^eyJ[A-Za-z0-9_-]+\./,
  /bearer\s+[A-Za-z0-9._-]{8,}/i,
  /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+@/i,
  /[?&](access_token|token|api[-_]?key|apikey|secret|password|sig|signature)=/i,
];

export function readCatalogFindings(cwd: string): Finding[] {
  return [...mcpFindings(cwd), ...pluginFindings(cwd)];
}

function mcpFindings(cwd: string): Finding[] {
  const findings: Finding[] = [];
  for (const file of yamlFiles(cwd, MCP_DIRECTORY)) {
    const label = posix(relative(cwd, join(cwd, MCP_DIRECTORY, file)));
    const parsed = readYamlFile(join(cwd, MCP_DIRECTORY, file));
    if (!parsed.ok) {
      findings.push({ scope: "mcp", code: "mcp-catalogo-invalido", target: label, detail: parsed.detail });
      continue;
    }
    const catalog = parsed.value;
    if (!isYamlObject(catalog)) {
      findings.push({
        scope: "mcp",
        code: "mcp-catalogo-invalido",
        target: label,
        detail: "o catálogo precisa ser um objeto YAML",
      });
      continue;
    }
    if (catalog.schemaVersion !== 1) {
      findings.push({
        scope: "mcp",
        code: "mcp-catalogo-invalido",
        target: label,
        detail: "schemaVersion precisa ser 1",
      });
      continue;
    }
    if (!isYamlObject(catalog.servers)) {
      findings.push({
        scope: "mcp",
        code: "mcp-catalogo-invalido",
        target: label,
        detail: "falta servers no catálogo",
      });
      continue;
    }
    for (const name of Object.keys(catalog.servers).sort()) {
      const server = catalog.servers[name];
      const target = `${label}#${name}`;
      if (!isYamlObject(server)) {
        findings.push({
          scope: "mcp",
          code: "mcp-servidor-invalido",
          target,
          detail: "o servidor precisa ser um objeto YAML",
        });
        continue;
      }
      findings.push(...serverFindings(target, server));
    }
  }
  return findings;
}

function serverFindings(target: string, server: YamlObject): Finding[] {
  const findings: Finding[] = [];
  const transport = server.transport;

  if (transport === undefined || transport === null) {
    findings.push({
      scope: "mcp",
      code: "mcp-servidor-invalido",
      target,
      detail: `falta transport (${TRANSPORTS.slice(0, -1).join(", ")} ou ${TRANSPORTS.at(-1)})`,
    });
  } else if (typeof transport !== "string" || !(TRANSPORTS as readonly string[]).includes(transport)) {
    findings.push({
      scope: "mcp",
      code: "mcp-servidor-invalido",
      target,
      detail: `transport não é ${TRANSPORTS.slice(0, -1).join(", ")} nem ${TRANSPORTS.at(-1)}`,
    });
  } else {
    const key = transport === "stdio" ? "command" : "url";
    const reference = `${key}FromEnv`;
    const direct = server[key];
    const fromEnv = server[reference];
    const hasDirect = direct !== undefined && direct !== null;
    const hasReference = fromEnv !== undefined && fromEnv !== null;

    if (!hasDirect && !hasReference) {
      findings.push({
        scope: "mcp",
        code: "mcp-servidor-invalido",
        target,
        detail: `falta ${key} ou ${reference} para transport ${transport}`,
      });
    }
    if (hasDirect && !isText(direct)) {
      findings.push({
        scope: "mcp",
        code: "mcp-servidor-invalido",
        target,
        detail: `${key} precisa ser um texto não vazio`,
      });
    }
  }

  for (const secret of credentials(server)) {
    findings.push({
      scope: "mcp",
      code: secret.reference ? "mcp-referencia-invalida" : "mcp-credencial-literal",
      target: `${target}.${secret.path}`,
      detail: secret.reference
        ? `${secret.key} precisa nomear uma variável de ambiente, não um valor`
        : `${secret.key} tem valor literal; credencial entra por referência de ambiente (*FromEnv)`,
    });
  }
  return findings;
}

function pluginFindings(cwd: string): Finding[] {
  const manifestPath = join(cwd, PLUGINS_MANIFEST);
  if (lstatOrNull(manifestPath) === null) {
    return [];
  }
  const parsed = readYamlFile(manifestPath);
  if (!parsed.ok) {
    return [
      { scope: "plugins", code: "plugin-manifesto-invalido", target: PLUGINS_MANIFEST, detail: parsed.detail },
    ];
  }
  const manifest = parsed.value;
  if (!isYamlObject(manifest)) {
    return [
      {
        scope: "plugins",
        code: "plugin-manifesto-invalido",
        target: PLUGINS_MANIFEST,
        detail: "o manifesto precisa ser um objeto YAML",
      },
    ];
  }
  if (manifest.schemaVersion !== 1) {
    return [
      {
        scope: "plugins",
        code: "plugin-manifesto-invalido",
        target: PLUGINS_MANIFEST,
        detail: "schemaVersion precisa ser 1",
      },
    ];
  }
  if (!isYamlObject(manifest.plugins) || Object.keys(manifest.plugins).length === 0) {
    return [
      {
        scope: "plugins",
        code: "plugin-manifesto-invalido",
        target: PLUGINS_MANIFEST,
        detail: "falta plugins no manifesto",
      },
    ];
  }

  const findings: Finding[] = [];
  const referenced = new Set<string>();
  for (const name of Object.keys(manifest.plugins).sort()) {
    const entry = manifest.plugins[name];
    if (!isYamlObject(entry)) {
      findings.push(invalidPlugin(name, "precisa ser um objeto"));
      continue;
    }
    const example = typeof entry.example === "string" ? entry.example.trim() : "";
    const auth = typeof entry.auth === "string" ? entry.auth.trim() : "";
    const permissions = entry.permissions;

    if (example === "") {
      findings.push(invalidPlugin(name, "falta example"));
    }
    if (auth === "") {
      findings.push(invalidPlugin(name, "falta auth"));
    }
    if (
      !Array.isArray(permissions) ||
      permissions.length === 0 ||
      permissions.some((item) => !isText(item))
    ) {
      findings.push(invalidPlugin(name, "permissions precisa ser uma lista de textos"));
    }
    if (example !== "") {
      referenced.add(example);
      findings.push(
        ...exampleFindings(cwd, name, example, {
          auth,
          permissions: Array.isArray(permissions) ? permissions.filter(isText) : [],
        }),
      );
    }
  }

  for (const file of exampleFiles(cwd)) {
    if (referenced.has(file)) {
      continue;
    }
    findings.push({
      scope: "plugins",
      code: "plugin-exemplo-orfao",
      target: file,
      detail: `o exemplo não é referenciado por ${PLUGINS_MANIFEST}`,
    });
  }
  return findings;
}

function exampleFindings(
  cwd: string,
  name: string,
  file: string,
  manifest: { auth: string; permissions: string[] },
): Finding[] {
  const root = resolve(cwd, PLUGINS_DIRECTORY);
  const path = resolve(root, file);
  const withinRoot = relative(root, path);
  const outside =
    withinRoot === ".." || withinRoot.startsWith(`..${sep}`) || isAbsolute(withinRoot);
  const invalidReference = (): Finding[] => [
    {
      scope: "plugins",
      code: "plugin-exemplo-invalido",
      target: name,
      detail: `${file} precisa ser um arquivo versionado dentro de ${PLUGINS_DIRECTORY}`,
    },
  ];
  if (outside || isIgnored(cwd, posix(relative(cwd, path)))) {
    return invalidReference();
  }

  const stats = lstatOrNull(path);
  if (stats === null) {
    return [
      {
        scope: "plugins",
        code: "plugin-exemplo-ausente",
        target: name,
        detail: `falta ${file} em ${PLUGINS_DIRECTORY}`,
      },
    ];
  }
  if (!stats.isFile()) {
    return invalidReference();
  }

  const parsed = readYamlFile(path);
  if (!parsed.ok || !isYamlObject(parsed.value)) {
    return [
      {
        scope: "plugins",
        code: "plugin-exemplo-invalido",
        target: name,
        detail: parsed.ok ? `${file} precisa ser um objeto YAML` : `${file}: ${parsed.detail}`,
      },
    ];
  }

  const example = parsed.value;
  const findings: Finding[] = [];
  const divergent = (detail: string): Finding => ({
    scope: "plugins",
    code: "plugin-exemplo-divergente",
    target: name,
    detail,
  });

  if (example.name !== name) {
    findings.push(divergent(`o name do exemplo não é ${name}`));
  }
  const source = isYamlObject(example.auth) ? example.auth.source : undefined;
  if (manifest.auth !== "" && typeof source === "string" && source !== manifest.auth) {
    findings.push(divergent(`o auth.source do exemplo não é ${manifest.auth}`));
  }
  if (Array.isArray(example.permissions)) {
    example.permissions.forEach((permission, index) => {
      if (isText(permission) && !manifest.permissions.includes(permission)) {
        findings.push({
          scope: "plugins",
          code: "plugin-permissao-desconhecida",
          target: name,
          detail: `a permissão permissions[${index}] do exemplo não está declarada no manifesto`,
        });
      }
    });
  }

  for (const secret of credentials(example)) {
    findings.push({
      scope: "plugins",
      code: "plugin-credencial-literal",
      target: `${name}.${secret.path}`,
      detail: `${secret.key} tem valor literal; credencial nunca entra no repositório`,
    });
  }
  return findings;
}

function invalidPlugin(name: string, detail: string): Finding {
  return {
    scope: "plugins",
    code: "plugin-manifesto-invalido",
    target: `${PLUGINS_MANIFEST}#${name}`,
    detail: `${name}: ${detail}`,
  };
}

interface Credential {
  /** O caminho da chave dentro do objeto (ex.: `auth.token`). */
  path: string;
  /** A última chave, que nomeia a regra quebrada. */
  key: string;
  /** `true` para `*FromEnv` com valor que não é nome de variável de ambiente. */
  reference: boolean;
}

/**
 * As chaves de credencial do objeto: valor literal onde cabia referência (`*FromEnv`
 * com valor que não é nome de env) ou valor com forma de segredo em qualquer chave.
 * Nunca devolve o valor lido — só onde ele está.
 */
function credentials(value: YamlValue, path: string[] = []): Credential[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => credentials(item, [...path, String(index)]));
  }
  if (typeof value === "string" && SECRET_VALUE.some((pattern) => pattern.test(value))) {
    const key = [...path].reverse().find((part) => !/^\d+$/.test(part)) ?? "valor";
    return [{ path: path.join("."), key, reference: false }];
  }
  if (!isYamlObject(value)) {
    return [];
  }

  const found: Credential[] = [];
  for (const [key, child] of Object.entries(value)) {
    const here = [...path, key];
    if (key.endsWith("FromEnv")) {
      if (typeof child !== "string" || !ENV_NAME.test(child)) {
        found.push({ path: here.join("."), key, reference: true });
      }
      continue;
    }
    if (CREDENTIAL_KEY.test(key) && (typeof child === "string" || typeof child === "number")) {
      const text = String(child).trim();
      const normalized = text.toLowerCase();
      if (!PLACEHOLDERS.has(normalized) && !POLICY_VALUES.has(normalized)) {
        found.push({ path: here.join("."), key, reference: false });
      }
      continue;
    }
    if (typeof child === "string" && SECRET_VALUE.some((pattern) => pattern.test(child))) {
      found.push({ path: here.join("."), key, reference: false });
      continue;
    }
    found.push(...credentials(child, here));
  }
  return found;
}

type Parsed = { ok: true; value: YamlValue } | { ok: false; detail: string };

function readYamlFile(path: string): Parsed {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return { ok: false, detail: `não consegui ler o arquivo: ${reason(error)}` };
  }
  try {
    return { ok: true, value: parseYamlLite(text) };
  } catch (error) {
    return { ok: false, detail: reason(error) };
  }
}

/**
 * Todo `*.yaml`/`*.yml` **versionado** abaixo do diretório, em ordem estável e relativo a
 * ele. O que o Git ignora fica de fora (ver `isIgnored`).
 */
function yamlFiles(cwd: string, directory: string, prefix = ""): string[] {
  let entries: string[];
  try {
    entries = readdirSync(join(cwd, directory, prefix)).sort();
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = prefix === "" ? entry : `${prefix}/${entry}`;
    if (isIgnored(cwd, join(directory, path))) {
      continue;
    }
    const stats = lstatOrNull(join(cwd, directory, path));
    if (stats?.isDirectory() === true) {
      files.push(...yamlFiles(cwd, directory, path));
      continue;
    }
    if (stats?.isFile() === true && /\.ya?ml$/.test(entry)) {
      files.push(path);
    }
  }
  return files;
}

/**
 * Os diretórios que o `.gitignore` reserva para estado local. Só valem quando o Git não
 * pode responder (fora de um repositório): dentro dele quem decide é o `check-ignore`.
 */
const LOCAL_SEGMENTS = new Set(["local", "runtime", "secrets", "state", "instances"]);

/** O caminho (relativo à raiz) está fora do que é versionado? */
function isIgnored(cwd: string, path: string): boolean {
  const result = spawnSync("git", ["check-ignore", "-q", "--", path], {
    cwd,
    stdio: "ignore",
  });
  if (result.status === 0) {
    return true;
  }
  if (result.status === 1) {
    return false;
  }
  return posix(path).split("/").slice(0, -1).some((segment) => LOCAL_SEGMENTS.has(segment));
}

/** Os `*.example.yaml` versionados do diretório de plugins (o que o manifesto deveria referenciar). */
function exampleFiles(cwd: string): string[] {
  try {
    return readdirSync(join(cwd, PLUGINS_DIRECTORY))
      .filter((name) => /\.example\.ya?ml$/.test(name))
      .filter((name) => !isIgnored(cwd, join(PLUGINS_DIRECTORY, name)))
      .sort();
  } catch {
    return [];
  }
}

