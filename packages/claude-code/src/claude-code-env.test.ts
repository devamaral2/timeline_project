import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { claudeChildEnv, claudeCodeCwd, claudeCodeEnabled, claudeCodeEnvFrom, claudeCodeOwner } from "./claude-code-env";

describe("o ambiente do claude que a API abre (ADR 0037)", () => {
  test("sai sem credencial da Anthropic, sem a sessao do Claude Code que abriu a API e sem os segredos da API", () => {
    const env = claudeChildEnv({
      PATH: "/usr/bin",
      HOME: "/home/dono",
      LANG: "pt_BR.UTF-8",
      CLAUDE_CONFIG_DIR: "/home/dono/.config/claude-pessoal",
      ANTHROPIC_API_KEY: "sk-ant",
      ANTHROPIC_BASE_URL: "https://proxy",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      OPENAI_API_KEY: "sk-oa",
      MCP_TOKEN: "mcp",
      HERMES_API_KEY: "h",
      DATABASE_URL: "file:x",
      GITHUB_TOKEN: "gh",
      AWS_SECRET_ACCESS_KEY: "aws",
      NODE_ENV: "development",
      NODE_OPTIONS: "--import tsx",
      SSH_AUTH_SOCK: "/run/ssh",
      UNSET: undefined,
    });
    expect(env).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/dono",
      LANG: "pt_BR.UTF-8",
      CLAUDE_CONFIG_DIR: "/home/dono/.config/claude-pessoal",
      SSH_AUTH_SOCK: "/run/ssh",
    });
  });

  test("liga sozinho so em desenvolvimento; a variavel manda em qualquer ambiente", () => {
    const env = (values: Record<string, string>) =>
      claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", BRAID_CLAUDE_CODE: "", MCP_OWNER_USER_ID: "dono", ...values });
    expect(claudeCodeEnabled(env({ NODE_ENV: "development" }))).toBe(true);
    expect(claudeCodeEnabled(env({ NODE_ENV: "production" }))).toBe(false);
    expect(claudeCodeEnabled(env({ NODE_ENV: "production", BRAID_CLAUDE_CODE: "on" }))).toBe(true);
    expect(claudeCodeEnabled(env({ NODE_ENV: "development", BRAID_CLAUDE_CODE: "off" }))).toBe(false);
  });

  test("sem o dono da maquina nunca liga: nao haveria a quem restringir os comandos", () => {
    const env = (values: Record<string, string>) => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", MCP_OWNER_USER_ID: "", ...values });
    expect(claudeCodeEnabled(env({ NODE_ENV: "development" }))).toBe(false);
    expect(claudeCodeEnabled(env({ NODE_ENV: "production", BRAID_CLAUDE_CODE: "on" }))).toBe(false);
    expect(claudeCodeOwner(env({}))).toBeUndefined();
    expect(claudeCodeOwner(env({ MCP_OWNER_USER_ID: "dono" }))).toBe("dono");
  });

  test("BRAID_CLAUDE_CODE sem diferenciar maiusculas; um valor estranho desliga em vez de derrubar a API", () => {
    const flag = (value: string) => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", BRAID_CLAUDE_CODE: value }).BRAID_CLAUDE_CODE;
    expect(flag("")).toBeUndefined();
    expect(flag(" ON ")).toBe("on");
    expect(flag("Off")).toBe("off");
    expect(flag("1")).toBe("off");
    expect(flag("true")).toBe("off");
  });

  test("a pasta da conversa: a configurada, senao ~/Documents/projects quando existe, senao a pasta pessoal", () => {
    const home = mkdtempSync(join(tmpdir(), "claude-cwd-"));
    const env = (values: Record<string, string>) => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", BRAID_CLAUDE_CWD: "", ...values });
    expect(claudeCodeCwd(env({}), home)).toBe(home);
    mkdirSync(join(home, "Documents", "projects"), { recursive: true });
    expect(claudeCodeCwd(env({}), home)).toBe(join(home, "Documents", "projects"));
    expect(claudeCodeCwd(env({ BRAID_CLAUDE_CWD: "/srv/codigo" }), home)).toBe("/srv/codigo");
  });
});

describe("a leitura do ambiente do processo (o worker nao tem a configuracao da API)", () => {
  test("o executavel e o `claude` do PATH quando nada diz outro; chave vazia vale como ausente", () => {
    expect(claudeCodeEnvFrom({}).BRAID_CLAUDE_EXECUTABLE).toBe("claude");
    expect(claudeCodeEnvFrom({ BRAID_CLAUDE_EXECUTABLE: "" }).BRAID_CLAUDE_EXECUTABLE).toBe("claude");
    expect(claudeCodeEnvFrom({ BRAID_CLAUDE_EXECUTABLE: "/opt/claude" }).BRAID_CLAUDE_EXECUTABLE).toBe("/opt/claude");
  });

  test("le o dono, a pasta e o ambiente de execucao", () => {
    expect(claudeCodeEnvFrom({ MCP_OWNER_USER_ID: "dono", BRAID_CLAUDE_CWD: "/srv", NODE_ENV: "development" })).toMatchObject({
      MCP_OWNER_USER_ID: "dono",
      BRAID_CLAUDE_CWD: "/srv",
      NODE_ENV: "development",
    });
  });
});
