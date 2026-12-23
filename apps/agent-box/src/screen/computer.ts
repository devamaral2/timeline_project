import { existsSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { proxyFlags, UDP_GUARD_FLAGS } from "../browser/guard-flags";
import { inheritedEnv } from "../safe-env";
import { keymapExpressions } from "./keymap";
import { type SupervisedProcess, Supervisor, type SupervisorOptions } from "./supervisor";

/** A tela do computador (ADR 0065): o numero do display do Xvfb e o tamanho dele. */
export const DISPLAY = ":99";
export const SCREEN_WIDTH = 1440;
export const SCREEN_HEIGHT = 900;
/** A porta de depuracao do Chromium da tela, so no loopback do conteiner: o `@playwright/mcp` de cada execucao se prende a ela. */
export const CDP_PORT = 9222;
/** A pasta do perfil do navegador dentro da pasta pessoal (no volume): os logins da pessoa ficam aqui. */
export const PROFILE_FOLDER = join(".config", "chromium-computador");
/** Quanto uma ferramenta espera a tela ficar pronta antes de desistir. */
const READY_TIMEOUT_MS = 30_000;

/** O que o box usa da tela. */
export interface BoxScreen {
  /** O endereco CDP do navegador da tela. */
  readonly cdpEndpoint: string;
  /** O que liga um programa a sessao grafica (o `DISPLAY`, o barramento D-Bus e a arvore de acessibilidade): as tools `desktop_*`. */
  readonly env: Readonly<Record<string, string>>;
  /** Espera a tela ficar pronta e diz qual e a vida do navegador: muda quando ele sobe de novo. */
  ready(signal?: AbortSignal): Promise<number>;
  status(): "starting" | "ready";
}

export interface ComputerScreenOptions {
  /** De onde os processos da tela herdam (a lista de `safe-env.ts` vale: nunca o segredo do box). `HOME` e a pasta pessoal. */
  env: Readonly<Record<string, string | undefined>>;
  chromiumPath: string;
  /** O proxy que filtra por onde o navegador sai (`@repo/runtime/filter-proxy`): vale para o que a pessoa e o agente abrem. */
  proxyUrl: string;
  /** O sandbox do proprio Chromium. Padrao: ligado; o box no conteiner o desliga (`config.ts`, `browserSandbox`). */
  sandbox?: boolean;
  xvfbPath?: string;
  openboxPath?: string;
  x11vncPath?: string;
  dbusPath?: string;
  cdpPort?: number;
  /** Onde ficam o soquete do X e a pasta da sessao. Padrao: `/tmp` (o Xvfb so cria o soquete ali). */
  tmpDir?: string;
  /** Onde o Xvfb mapeia a tela inteira (`Xvfb_screen0`, formato XWD): a captura sem programa nenhum. Padrao: em memoria. */
  framebufferDir?: string;
  /** Argumentos a mais para o Chromium (os testes o poem em `--headless`). */
  chromiumArgs?: string[];
  supervisor?: SupervisorOptions;
}

/** Fecha o navegador pelo CDP (`Browser.close`): e o unico jeito em que ele grava os cookies antes de sair (um SIGTERM os perde). */
export async function closeBrowser(endpoint: string): Promise<void> {
  const version = (await (await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2000) })).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    let asked = false;
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      asked = true;
    });
    socket.addEventListener("close", () => resolve());
    // Saindo, o Chromium pode derrubar a conexao sem o quadro de fechamento (o `error` vem antes do `close`). Com o pedido ja enviado
    // nao e falha: quem diz que ele saiu e o processo, e um SIGKILL agora perderia os cookies que ele ainda esta gravando.
    socket.addEventListener("error", () => {
      if (!asked) reject(new Error("o navegador nao respondeu ao fechar"));
    });
  });
}

/**
 * A tela do computador da pessoa (ADR 0065): o servidor grafico (Xvfb), o barramento D-Bus da sessao, o gerenciador de janelas
 * (openbox), um Chromium visivel, sempre aberto, com o perfil no volume, e o x11vnc, por onde a pessoa ve a tela. Tudo supervisionado:
 * o que cai volta sozinho, sem tocar no box. Nenhum deles escuta fora do conteiner: o X e o x11vnc so tem soquete local e o CDP so
 * atende o loopback.
 */
export class ComputerScreen implements BoxScreen {
  readonly cdpEndpoint: string;
  readonly env: Readonly<Record<string, string>>;
  /** O soquete unix do x11vnc: a tela para ver. Nenhuma porta. */
  readonly vncSocket: string;
  private readonly supervisor: Supervisor;
  private readonly folders: string[];

  constructor(options: ComputerScreenOptions) {
    const tmp = options.tmpDir ?? "/tmp";
    const inherited = inheritedEnv(options.env);
    const home = inherited.HOME;
    if (!home) throw new Error("A tela precisa de uma pasta pessoal (HOME).");
    const port = options.cdpPort ?? CDP_PORT;
    this.cdpEndpoint = `http://127.0.0.1:${port}`;

    const runtime = join(tmp, "agent-box-screen");
    const cache = inherited.XDG_CACHE_HOME ?? join(tmp, "cache");
    const sockets = join(tmp, ".X11-unix");
    const socket = join(sockets, `X${DISPLAY.slice(1)}`);
    const framebuffer = options.framebufferDir ?? "/dev/shm/agent-box-screen";
    const profile = join(home, PROFILE_FOLDER);
    const vncSocket = join(runtime, "vnc.sock");
    this.vncSocket = vncSocket;
    this.folders = [home, runtime, cache, framebuffer];
    // O barramento D-Bus da sessao, num endereco fixo: e por ele que o `agent-desktop` acha a arvore de acessibilidade (AT-SPI).
    const bus = join(runtime, "bus");
    this.env = { DISPLAY, XDG_RUNTIME_DIR: runtime, DBUS_SESSION_BUS_ADDRESS: `unix:path=${bus}`, ACCESSIBILITY_ENABLED: "1" };
    const env = { ...inherited, ...this.env, XDG_CACHE_HOME: cache };

    const xvfb: SupervisedProcess = {
      name: "xvfb",
      command: options.xvfbPath ?? "Xvfb",
      args: [DISPLAY, "-screen", "0", `${SCREEN_WIDTH}x${SCREEN_HEIGHT}x24`, "-nolisten", "tcp", "-ac", "-fbdir", framebuffer],
      env,
      prepare: async () => {
        // O `/tmp` do pod nasce vazio, e o Xvfb, sem root, nao cria a pasta dos soquetes como espera: ela e criada aqui.
        await mkdir(sockets, { recursive: true });
        await chmod(sockets, 0o1777).catch(() => undefined);
        // Trava e soquete de uma vida anterior: o Xvfb recusaria o display.
        await rm(join(tmp, `.X${DISPLAY.slice(1)}-lock`), { force: true });
        await rm(socket, { force: true });
      },
      ready: async () => existsSync(socket),
    };
    const dbus: SupervisedProcess = {
      name: "dbus",
      command: options.dbusPath ?? "dbus-daemon",
      args: ["--session", "--nofork", "--nopidfile", `--address=unix:path=${bus}`],
      env,
      needs: ["xvfb"],
      prepare: () => rm(bus, { force: true }),
      ready: async () => existsSync(bus),
    };
    // Os acentos entram no mapa de teclado quando a sessao sobe (o openbox roda o `--startup` uma vez): criados so na primeira
    // digitacao, o Chromium pode perder o primeiro toque de cada um.
    const keymap = join(runtime, "keymap");
    const openbox: SupervisedProcess = {
      name: "openbox",
      command: options.openboxPath ?? "openbox",
      args: ["--startup", `xmodmap ${keymap}`],
      env,
      needs: ["xvfb"],
      prepare: () => writeFile(keymap, keymapExpressions()),
    };
    const chromium: SupervisedProcess = {
      name: "chromium",
      command: options.chromiumPath,
      args: [
        `--user-data-dir=${profile}`,
        "--remote-debugging-address=127.0.0.1",
        `--remote-debugging-port=${port}`,
        // No conteiner o sandbox do Chromium nao sobe (`config.ts`, `browserSandbox`); `--test-type` tira o aviso da flag na tela.
        ...((options.sandbox ?? true) ? [] : ["--no-sandbox", "--test-type"]),
        ...proxyFlags(options.proxyUrl),
        ...UDP_GUARD_FLAGS,
        // As paginas entram na arvore de acessibilidade, que e o que as tools `desktop_*` leem.
        "--force-renderer-accessibility",
        "--no-first-run",
        "--no-default-browser-check",
        // Sem chaveiro no conteiner: os cookies cifrados abrem no conteiner seguinte.
        "--password-store=basic",
        `--disk-cache-dir=${join(cache, "chromium")}`,
        // Os shaders compilados tambem sao cache: nao vao para o perfil, que esta no volume.
        "--disable-gpu-shader-disk-cache",
        // Continua de onde parou: depois de um fechamento normal, abas e logins de sessao voltam.
        "--restore-last-session",
        "--hide-crash-restore-bubble",
        "--disable-component-update",
        "--disable-features=Translate,MediaRouter",
        "--start-maximized",
        "--window-position=0,0",
        `--window-size=${SCREEN_WIDTH},${SCREEN_HEIGHT}`,
        ...(options.chromiumArgs ?? []),
      ],
      env,
      needs: ["xvfb", "dbus"],
      prepare: async () => {
        await mkdir(profile, { recursive: true });
        // A trava do perfil guarda o nome da maquina: no conteiner seguinte o Chromium diria que outro computador o usa.
        for (const lock of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) await rm(join(profile, lock), { force: true });
      },
      ready: async () => (await fetch(`${this.cdpEndpoint}/json/version`, { signal: AbortSignal.timeout(1000) })).ok,
      quit: () => closeBrowser(this.cdpEndpoint),
    };
    // Sem `-pointer_mode 1` o x11vnc atrasa o ponteiro e a tecla seguinte o ultrapassa (a primeira letra cairia no campo anterior);
    // sem `-nowireframe`, o arraste comeca fora de onde o botao foi apertado.
    // Quem mostra a tela a pessoa (ADR 0065) e recebe o mouse e o teclado de quem a controla: quem deixa a entrada passar e o filtro do
    // box (`rfb-filter`), por isso nao leva `-viewonly`. So atende o soquete unix, sem comandos
    // externos, sem controle remoto, sem area de transferencia e sem ler o `.x11vncrc` da pasta pessoal.
    const x11vnc: SupervisedProcess = {
      name: "x11vnc",
      command: options.x11vncPath ?? "x11vnc",
      args: ["-display", DISPLAY, "-unixsock", vncSocket, "-rfbport", "0", "-rfbportv6", "-1", "-noipv6", "-no6", "-pointer_mode", "1", "-nowireframe", "-noscrollcopyrect", "-forever", "-shared", "-nopw", "-norc", "-noremote", "-nocmds", "-nosel", "-noxdamage", "-quiet"],
      env,
      needs: ["xvfb"],
      optional: true,
      prepare: () => rm(vncSocket, { force: true }),
      ready: async () => existsSync(vncSocket),
    };
    this.supervisor = new Supervisor([xvfb, dbus, openbox, chromium, x11vnc], options.supervisor);
  }

  /** Cria as pastas que a sessao precisa e sobe os processos; nao espera a tela ficar pronta. */
  async start(): Promise<void> {
    for (const folder of this.folders) await mkdir(folder, { recursive: true, mode: 0o700 });
    this.supervisor.start();
  }

  /** Fecha o navegador com calma (os cookies vao para o volume) e depois o resto. */
  stop(): Promise<void> {
    return this.supervisor.stop();
  }

  status(): "starting" | "ready" {
    return this.supervisor.up() ? "ready" : "starting";
  }

  async ready(signal?: AbortSignal): Promise<number> {
    const deadline = AbortSignal.timeout(READY_TIMEOUT_MS);
    try {
      await this.supervisor.ready(signal ? AbortSignal.any([signal, deadline]) : deadline);
    } catch {
      throw new Error("A tela do computador não respondeu; tente de novo em instantes.");
    }
    return this.supervisor.generation("chromium");
  }
}
