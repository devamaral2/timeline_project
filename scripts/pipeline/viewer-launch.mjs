// Como o pipeline garante o painel no ar e o abre no navegador. Nada aqui pode derrubar ou atrasar um
// deploy: `startPanel` nunca lanca, e qualquer problema vira uma linha de aviso.

import { execFileSync, spawn } from "node:child_process";
import { get } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PORT = 4747;
const UNIT = "braid-pipeline-painel";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** O /api/health do painel naquela porta, ou null se nada responde (ou nao e o painel). */
export function probe(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const request = get({ host: "127.0.0.1", port, path: "/api/health", timeout: timeoutMs }, (response) => {
      let body = "";
      // Resposta cortada no meio (o servico caiu depois dos cabecalhos) nao emite "end": sem isto a sonda ficava pendente.
      response.on("error", () => resolve(null));
      response.on("aborted", () => resolve(null));
      response.on("close", () => resolve(null));
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => {
        try {
          const health = JSON.parse(body);
          resolve(health && health.ok === true ? health : null);
        } catch {
          resolve(null);
        }
      });
    });
    request.on("timeout", () => {
      resolve(null);
      request.destroy();
    });
    request.on("error", () => resolve(null));
  });
}

const hasSystemdRun = () => {
  try {
    execFileSync("systemd-run", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

/**
 * Inicia o processo do painel, fora do processo do pipeline. Dentro de um servico do systemd (o timer),
 * os filhos morrem junto com a unidade; por isso la o painel vira uma unidade transiente propria.
 */
function startProcess({ stateDir, port, idleMinutes, env }) {
  const args = [join(SCRIPT_DIR, "viewer-cli.mjs"), "--state-dir", stateDir, "--port", String(port), "--idle-minutes", String(idleMinutes)];
  const underSystemd = Boolean(env.INVOCATION_ID) && hasSystemdRun();
  const [command, commandArgs] = underSystemd
    ? ["systemd-run", ["--user", "--collect", "--quiet", `--unit=${UNIT}`, process.execPath, ...args]]
    : [process.execPath, args];
  const child = spawn(command, commandArgs, { detached: true, stdio: "ignore", env });
  child.on("error", () => {});
  child.unref();
}

// O ambiente grafico de quem esta logado: o servico do systemd nao o herda, mas o systemd do usuario o guarda.
function graphicalEnv(env) {
  try {
    const shown = execFileSync("systemctl", ["--user", "show-environment"], { encoding: "utf8", timeout: 3000 });
    const wanted = ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE"];
    const found = {};
    for (const line of shown.split("\n")) {
      const [key, ...rest] = line.split("=");
      if (wanted.includes(key) && rest.length) found[key] = rest.join("=");
    }
    return { ...found, ...env };
  } catch {
    return env;
  }
}

export function openBrowser(url, env = process.env, log = console.log) {
  try {
    const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore", env: graphicalEnv(env) });
    child.on("error", (error) => log(`Nao consegui abrir o navegador (${error.message}); o painel segue em ${url}`));
    child.on("exit", (code) => {
      if (code) log(`O xdg-open saiu com codigo ${code}; abra ${url} no navegador.`);
    });
    child.unref();
  } catch (error) {
    log(`Nao consegui abrir o navegador (${error.message}); o painel segue em ${url}`);
  }
}

/**
 * Garante o painel no ar, escreve o endereco no log e, uma vez por execucao, abre o navegador (so se ninguem
 * ja o esta olhando (nenhum stream aberto e nenhuma pagina que consultou o painel ha pouco) e BRAID_PIPELINE_OPEN nao for 0). Devolve o endereco, ou null se o painel nao subiu.
 */
export async function startPanel({ stateDir, env = process.env, log = console.log, open = openBrowser }) {
  try {
    const port = Number(env.BRAID_PIPELINE_UI_PORT || DEFAULT_PORT);
    const idleMinutes = Number(env.BRAID_PIPELINE_UI_IDLE_MINUTES || 30);
    let health = await probe(port);
    if (!health) {
      startProcess({ stateDir, port, idleMinutes, env });
      for (let attempt = 0; attempt < 40 && !health; attempt++) {
        await sleep(100);
        health = await probe(port);
      }
    }
    // Sem ?run=: a pagina segue sozinha a execucao mais recente, entao um painel aberto serve a proxima tambem.
    const url = `http://127.0.0.1:${port}/`;
    if (!health) {
      log(`Painel do pipeline nao subiu em http://127.0.0.1:${port} (o deploy segue sem ele).`);
      return null;
    }
    log(`Painel do pipeline: ${url}`);
    if (env.BRAID_PIPELINE_OPEN !== "0" && health.clients === 0 && !health.viewing) open(url, env, log);
    return url;
  } catch (error) {
    log(`Painel do pipeline indisponivel: ${error.message} (o deploy segue sem ele).`);
    return null;
  }
}
