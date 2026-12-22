import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { createMachineOwner } from "@repo/runtime/machine-owner";
import { claudeChildEnv, claudeCodeCwd, claudeCodeEnabled, claudeCodeEnvFrom, claudeCodeOwner } from "./claude-code-env";

const KEY = "bak_chave-do-dono";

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
      // A chave do dono desta maquina e o endereco interno do auth ficam no processo da API e do worker: o `claude` roda comandos.
      BRAID_OWNER_ACCESS_KEY: KEY,
      AUTH_INTERNAL_URL: "http://127.0.0.1:3700",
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

  test("e uma lista de permissao: a variavel que ninguem nomeou nao passa, tenha o nome que tiver", () => {
    const env = claudeChildEnv({
      PATH: "/usr/bin",
      // Nomes que uma lista de bloqueio so pegaria se alguem lembrasse deles.
      STRIPE_LIVE: "sk_live",
      GH_ENTERPRISE: "gh",
      CLOUDFLARE_ACCOUNT: "cf",
      PGPASSFILE: "/home/dono/.pgpass",
      WORKER_AGENTS_LEASE_MS: "60000",
      ADMIN_PASSWORD: "senha",
      NOVO_PROVEDOR_CHAVE: "x",
      OPENROUTER_API_KEY: "sk-or",
      FREE_MODEL_API_KEY: "sk-conferencia",
      // O cofre de senhas e a sessao grafica do dono nao sao do `claude`.
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
      DISPLAY: ":0",
      WAYLAND_DISPLAY: "wayland-1",
    });
    expect(env).toEqual({ PATH: "/usr/bin" });
  });

  test("passam a localidade, as pastas da sessao, o proxy e os certificados da maquina", () => {
    const env = claudeChildEnv({
      LC_ALL: "pt_BR.UTF-8",
      XDG_CONFIG_HOME: "/home/dono/.config",
      XDG_RUNTIME_DIR: "/run/user/1000",
      HTTPS_PROXY: "http://proxy:3128",
      https_proxy: "http://proxy:3128",
      NO_PROXY: "localhost",
      NODE_EXTRA_CA_CERTS: "/etc/ssl/ca.pem",
      TMPDIR: "/tmp",
    });
    expect(Object.keys(env).sort()).toEqual(
      ["HTTPS_PROXY", "LC_ALL", "NODE_EXTRA_CA_CERTS", "NO_PROXY", "TMPDIR", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "https_proxy"].sort(),
    );
  });

  test("liga sozinho so em desenvolvimento; a variavel manda em qualquer ambiente", () => {
    const env = (values: Record<string, string>) =>
      claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", BRAID_CLAUDE_CODE: "", BRAID_OWNER_ACCESS_KEY: KEY, ...values });
    expect(claudeCodeEnabled(env({ NODE_ENV: "development" }))).toBe(true);
    expect(claudeCodeEnabled(env({ NODE_ENV: "production" }))).toBe(false);
    expect(claudeCodeEnabled(env({ NODE_ENV: "production", BRAID_CLAUDE_CODE: "on" }))).toBe(true);
    expect(claudeCodeEnabled(env({ NODE_ENV: "development", BRAID_CLAUDE_CODE: "off" }))).toBe(false);
  });

  test("sem a chave de acesso do dono nunca liga: nao haveria a quem restringir os comandos", () => {
    const env = (values: Record<string, string>) => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", BRAID_OWNER_ACCESS_KEY: "", ...values });
    expect(claudeCodeEnabled(env({ NODE_ENV: "development" }))).toBe(false);
    expect(claudeCodeEnabled(env({ NODE_ENV: "production", BRAID_CLAUDE_CODE: "on" }))).toBe(false);
    // So uma chave de acesso conta: uma chave de dispositivo ou um JWT colados ali nao ligam nada.
    expect(claudeCodeEnabled(env({ NODE_ENV: "development", BRAID_OWNER_ACCESS_KEY: "bdk_dispositivo" }))).toBe(false);
    expect(claudeCodeEnabled(env({ NODE_ENV: "development", BRAID_OWNER_ACCESS_KEY: KEY }))).toBe(true);
  });

  test("o dono e o usuario que o auth devolve para a chave; sem chave, recusada ou com o auth fora, ninguem", async () => {
    const ask = async (status: number | "falha", body: unknown = { userId: "ana" }, values: Record<string, string> = {}) => {
      const env = claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", BRAID_OWNER_ACCESS_KEY: KEY, AUTH_INTERNAL_URL: "http://127.0.0.1:3700", ...values });
      const owner = createMachineOwner({
        key: env.BRAID_OWNER_ACCESS_KEY,
        authInternalUrl: env.AUTH_INTERNAL_URL,
        fetch: (async () => {
          if (status === "falha") throw new TypeError("fetch failed");
          return new Response(JSON.stringify(body), { status });
        }) as unknown as typeof fetch,
      });
      return claudeCodeOwner(env, owner);
    };
    expect(await ask(200)).toBe("ana");
    expect(await ask(401, {})).toBeUndefined();
    expect(await ask("falha")).toBeUndefined();
    expect(await ask(200, { userId: "ana" }, { BRAID_OWNER_ACCESS_KEY: "" })).toBeUndefined();
    expect(await ask(200, { userId: "ana" }, { AUTH_INTERNAL_URL: "" })).toBeUndefined();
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

  test("le a chave do dono, o auth, a pasta e o ambiente de execucao", () => {
    expect(
      claudeCodeEnvFrom({ BRAID_OWNER_ACCESS_KEY: KEY, AUTH_INTERNAL_URL: "http://127.0.0.1:3700", BRAID_CLAUDE_CWD: "/srv", NODE_ENV: "development" }),
    ).toMatchObject({
      BRAID_OWNER_ACCESS_KEY: KEY,
      AUTH_INTERNAL_URL: "http://127.0.0.1:3700",
      BRAID_CLAUDE_CWD: "/srv",
      NODE_ENV: "development",
    });
  });
});
