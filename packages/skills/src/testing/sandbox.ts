import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { runCli } from "../cli";
import { PROVIDER_DEFAULTS } from "../distribution";

/**
 * O repositório de mentira das suítes do motor de skills: um diretório temporário, o CLI
 * rodando com ele como `cwd` e os helpers que todas as suítes copiavam — a skill canônica,
 * o JSON de contrato, a fotografia do que está no disco. A fixture não decide nada: cada
 * teste continua escrevendo o estado que quer provar.
 */
export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

export interface WriteSkillOptions {
  /** O `SKILL.md`; sem ele, o frontmatter válido com o nome do diretório. */
  skillMarkdown?: string;
  /** `false` para não escrever `agents/openai.yaml`; um texto escreve outro conteúdo. */
  metadata?: boolean | string;
  /** O diretório de skills por provider (ex.: `.pi/skills`); o padrão é o canônico. */
  directory?: string;
}

export interface Sandbox {
  /** A raiz do checkout de mentira; tudo abaixo dela. */
  root: string;
  /** Roda o CLI de skills com `root` como diretório de trabalho. */
  cli(...argv: string[]): Promise<Result>;
  writeSkill(name: string, options?: WriteSkillOptions): void;
  writeJson(path: string, value: unknown): void;
  /** A distribuição declarada, com os padrões documentados e as exceções pedidas. */
  writeContract(assignments?: Record<string, Record<string, boolean>>): void;
  /** Caminho, tipo e conteúdo de tudo o que existe abaixo da raiz (links incluídos). */
  snapshot(directory?: string): string[];
  /** Apaga o checkout temporário. */
  remove(): void;
}

export function createSandbox(prefix: string): Sandbox {
  const root = mkdtempSync(join(tmpdir(), `skills-${prefix}-`));

  return {
    root,
    async cli(...argv: string[]): Promise<Result> {
      const output: Result = { code: 0, stdout: "", stderr: "" };
      output.code = await runCli(argv, {
        cwd: root,
        stdout: (text) => {
          output.stdout += text;
        },
        stderr: (text) => {
          output.stderr += text;
        },
      });
      return output;
    },
    writeSkill(name, options = {}) {
      const directory = join(root, options.directory ?? ".agents/skills", name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "SKILL.md"), options.skillMarkdown ?? definition(name));
      if (options.metadata !== false) {
        mkdirSync(join(directory, "agents"), { recursive: true });
        writeFileSync(
          join(directory, "agents", "openai.yaml"),
          typeof options.metadata === "string" ? options.metadata : metadataText(name),
        );
      }
    },
    writeJson(path, value) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), `${JSON.stringify(value, null, 2)}\n`);
    },
    writeContract(assignments = {}) {
      this.writeJson(".agents/skills.distribution.json", {
        version: 1,
        defaults: { ...PROVIDER_DEFAULTS },
        assignments,
      });
    },
    snapshot(directory = root) {
      return snapshotTree(root, directory);
    },
    remove() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** O `SKILL.md` mínimo válido para o nome dado. */
export function definition(name: string, description = `Descrição de ${name}.`): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
}

/** O `agents/openai.yaml` mínimo válido para o nome dado. */
export function metadataText(name: string): string {
  return `interface:\n  display_name: "${name}"\n  short_description: "Skill ${name} do repositório"\n  default_prompt: "Use $${name} para a tarefa"\n`;
}

function snapshotTree(root: string, directory: string): string[] {
  const entries: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    const stats = lstatSync(path);
    const label = relative(root, path);
    if (stats.isSymbolicLink()) {
      entries.push(`${label} -> ${readlinkSync(path)}`);
    } else if (stats.isDirectory()) {
      entries.push(`${label}/`);
      entries.push(...snapshotTree(root, path));
    } else {
      entries.push(`${label}: ${readFileSync(path, "utf8")}`);
    }
  }
  return entries;
}
