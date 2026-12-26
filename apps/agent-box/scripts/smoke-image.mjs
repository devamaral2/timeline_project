#!/usr/bin/env node
// Fumaca da imagem do box (ADR 0050, 0057 e 0065): roda o conteiner com as mesmas restricoes e os mesmos volumes graváveis do pod que o
// apps/box-controller cria, e prova nele a tela do computador: um navegador so e visivel, a posse da tela, a volta sozinha do que cai, as
// ferramentas `desktop_*` (ler, digitar, clicar e o print da tela inteira), o que fica quando o conteiner e trocado, que a tela se ve
// pela porta do box so para ver, e que nada escuta fora do loopback alem da porta do box. Prova tambem a protecao do box (spec #534):
// o navegador nao abre o que e interno, os processos de uma execucao acabam com ela, a pasta pessoal do terminal e de cada execucao, e
// por que o sandbox do Chromium fica desligado aqui. As chamadas levam o token por execucao como
// o auth o assina (ADR 0061) e a tela a credencial que ele assina (ADR 0065), conferidos pelo box no JWKS que um servidor dentro do
// conteiner publica. Precisa do Docker, da imagem
// construida e do `@repo/runtime` compilado (`pnpm turbo run build --filter=@repo/runtime`).
//
//   docker build -f apps/agent-box/Dockerfile -t braid-agent-box:dev .
//   node apps/agent-box/scripts/smoke-image.mjs [imagem]
//
// O volume da pessoa e uma pasta temporaria do host montada em /workspace, apagada no fim (o script nao cria volume do Docker).
//
// A pagina de teste roda num segundo conteiner, numa rede do Docker com uma faixa de endereco que nao e reservada (PAGE_SUBNET): o
// navegador do box recusa rede privada e loopback, e a pagina precisa parecer a internet. O script remove a rede no fim.
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";

const require = createRequire(import.meta.url);
const { userBoxId } = require("../../../packages/runtime/dist/user-box.js");

const image = process.argv[2] ?? "braid-agent-box:dev";
const owner = "smoke";
// O auth de mentira: a chave com que os tokens sao assinados e o JWKS dela, que o box busca dentro do conteiner.
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const JWKS = JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "smoke" }] });
const JWKS_PORT = 8098;
const JWKS_SERVER = `require("node:http").createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(${JSON.stringify(JWKS)});
}).listen(${JWKS_PORT}, "127.0.0.1")`;
const volume = mkdtempSync(join(tmpdir(), "agent-box-smoke-"));
// Como a pasta que o armazenamento do k3s cria para o volume: gravavel pelo usuario do pod.
chmodSync(volume, 0o777);
const containers = [];
let name = "";
let base = "";

const PAGE_PORT = 8099;
const PAGE_HOST = "pagina.smoke";
/** Uma faixa publica (a guarda do box a trata como internet), que aqui so existe na ponte do Docker. */
const PAGE_SUBNET = "11.99.99.0/24";
const network = `agent-box-smoke-${process.pid}`;
const pageContainer = `${network}-pagina`;
// O mesmo teto de processos do compose.yaml: a tela inteira tem de caber nele.
const PIDS_LIMIT = /^\s*pids_limit:\s*(\d+)/m.exec(readFileSync(new URL("../compose.yaml", import.meta.url), "utf8"))[1];
const MAGENTA = 0xff00aa;
const GREEN = 0x00ff55;
/** A pagina de teste, servida pelo segundo conteiner: `/entrar` da um login (um cookie que dura e um de sessao), `/` mostra quem entrou. */
/** A pessoa no controle (ADR 0065): uma pagina de entrar com usuario e senha, que rola e tem onde arrastar. */
const LOGIN = { user: "joão.é", password: "S3nh@ção!" };
const PAGE_SERVER = `require("node:http").createServer((request, response) => {
  if (request.url.startsWith("/login")) {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    return request.on("end", () => {
      const form = new URLSearchParams(body);
      const right = form.get("usuario") === ${JSON.stringify(LOGIN.user)} && form.get("senha") === ${JSON.stringify(LOGIN.password)};
      if (right) response.setHeader("set-cookie", "conta=ok; Max-Age=3600");
      response.setHeader("content-type", "text/html; charset=utf-8");
      if (request.method === "POST") return response.end('<!doctype html><title>Conta</title><p>' + (right ? "Bem-vindo " + form.get("usuario") : "recusado") + "</p>");
      response.end('<!doctype html><meta charset="utf-8"><title>Entrar</title><body style="margin:0;height:3000px"><form method="post" action="/login">'
        + '<input id="usuario" name="usuario" aria-label="Usuario"><input id="senha" name="senha" type="password" aria-label="Senha"><button id="entrar">Entrar</button></form>'
        + '<div id="arrasta" style="width:300px;height:60px;background:#ccc">arraste</div><p id="arrasto">nada</p>'
        + '<script>let from; arrasta.onmousedown = (e) => (from = e.clientX); addEventListener("mouseup", (e) => { if (from !== undefined) { arrasto.textContent = "arrastou:" + Math.round(e.clientX - from); from = undefined; } });</scr' + 'ipt>');
    });
  }
  if (request.url.startsWith("/desvio")) {
    response.writeHead(302, { location: "http://127.0.0.1:${JWKS_PORT}/desviado" });
    return response.end();
  }
  if (request.url.startsWith("/entrar")) response.setHeader("set-cookie", ["login=ana; Max-Age=3600; HttpOnly", "sessao=viva; HttpOnly"]);
  const color = request.url.startsWith("/verde") ? "#00ff55" : "#ff00aa";
  response.setHeader("content-type", "text/html");
  if (request.url.startsWith("/formulario")) return response.end('<!doctype html><meta charset="utf-8"><title>Formulario</title><body><input aria-label="Campo de teste" id="campo"><button onclick="resultado.textContent=\\'clicado:\\'+campo.value">Enviar teste</button><p id="resultado">nada</p>');
  response.end('<!doctype html><title>Teste</title><body style="margin:0;height:100vh;background:' + color + '"><p id="quem">' + (request.headers.cookie || "ninguem") + "</p>");
}).listen(${PAGE_PORT}, "0.0.0.0")`;
const page = (path = "/") => `http://${PAGE_HOST}:${PAGE_PORT}${path}`;

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const inside = (script) => docker("exec", name, "node", "-e", script);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (runId, projectId, destination = "computer") => {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: owner, run: runId, role: "coder", prj: projectId, aud: destination, iat: now, exp: now + 600, jti: randomUUID() };
  const input = `${part({ alg: "EdDSA", typ: "run+jwt", kid: "smoke" })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
};

/** A credencial da tela como o auth a assina ao trocar o bilhete. */
const screenToken = () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: owner, cmp: userBoxId(owner), aud: "screen", iat: now, exp: now + 60, jti: randomUUID() };
  const input = `${part({ alg: "EdDSA", typ: "screen+jwt", kid: "smoke" })}.${part(payload)}`;
  return `${input}.${sign(null, Buffer.from(input), privateKey).toString("base64url")}`;
};

const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) process.exitCode = 1;
};

async function call(runId, projectId, tool, args = {}, key) {
  const client = new Client({ name: "smoke", version: "1" });
  const headers = { authorization: `Bearer ${token(runId, projectId)}`, ...(key ? { "idempotency-key": key } : {}) };
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }));
  try {
    const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 120_000 });
    return { isError: result.isError === true, content: result.content, text: result.content.map((block) => block.text ?? "").join("\n") };
  } finally {
    await client.close();
  }
}
/** Uma chamada que tem de dar certo. */
async function ran(runId, projectId, tool, args, key) {
  const result = await call(runId, projectId, tool, args, key);
  if (result.isError) throw new Error(`${tool}: ${result.text}`);
  return result;
}
const control = (action, runId, projectId) => fetch(`${base}/v1/runs/self/${action}`, { method: "POST", headers: { authorization: `Bearer ${token(runId, projectId)}` } });

const health = () => fetch(`${base}/health`).then((response) => response.json(), () => undefined);

async function until(what, condition, timeoutMs = 30_000) {
  const limit = Date.now() + timeoutMs;
  while (Date.now() < limit) {
    if (await condition()) return true;
    await sleep(100);
  }
  throw new Error(`prazo vencido esperando ${what}`);
}

/**
 * Sobe um conteiner com o que o pod tem (apps/box-controller/src/manifests.ts): sem root, sem capabilities, sem escalar privilegio,
 * seccomp e AppArmor padrao, raiz so leitura, `/tmp` vazio (o emptyDir, com o grupo do fsGroup), `/dev/shm` de 1 GiB, o volume da
 * pessoa em /workspace, os limites de memoria e CPU, e do ambiente so o que o Secret e o manifesto dao. O CMD e o da imagem.
 */
async function start(suffix) {
  name = `agent-box-smoke-${process.pid}-${suffix}`;
  containers.push(name);
  const since = Date.now();
  docker(
    "run", "-d", "--name", name,
    "--user", "1000:1000",
    "--read-only",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges:true",
    "--tmpfs", "/tmp:rw,exec,nosuid,nodev,mode=2777,gid=1000",
    "--shm-size", "1g",
    "--pids-limit", PIDS_LIMIT,
    "--network", network,
    "-v", `${volume}:/workspace`,
    "--memory", "3g", "--cpus", "2",
    "-e", "AGENT_BOX_MODE=container",
    "-e", `AGENT_BOX_OWNER_USER_ID=${owner}`,
    "-e", `AGENT_BOX_AUTH_JWKS_URL=http://127.0.0.1:${JWKS_PORT}/.well-known/jwks.json`,
    "-p", "127.0.0.1::3800",
    image,
  );
  // O Docker escolhe uma porta livre do host (a saida e `127.0.0.1:<porta>`).
  base = `http://127.0.0.1:${docker("port", name, "3800/tcp").trim().split("\n")[0].split(":").pop()}`;
  await until("a tela ficar pronta", async () => (await health())?.screen === "ready", 60_000);
  const readyMs = Date.now() - since;
  docker("exec", "-d", name, "node", "-e", JWKS_SERVER);
  await until("o JWKS de teste", () => inside(`fetch("http://127.0.0.1:${JWKS_PORT}").then((r) => console.log(r.status), () => console.log(0))`).trim() === "200");
  await until("a pagina de teste", () => inside(`fetch("${page()}").then((r) => console.log(r.status), () => console.log(0))`).trim() === "200");
  return readyMs;
}

/** Quanto da tela inteira tem a cor, lendo o framebuffer que o Xvfb mapeia (formato XWD): o que um print da tela mostraria. */
function screenShare(color) {
  const dump = execFileSync("docker", ["exec", name, "cat", "/dev/shm/agent-box-screen/Xvfb_screen0"], { maxBuffer: 32 * 1024 * 1024 });
  const [headerSize, width, height, bytesPerLine, colors] = [0, 4, 5, 12, 19].map((field) => dump.readUInt32BE(field * 4));
  const pixels = headerSize + colors * 12;
  let found = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) if ((dump.readUInt32LE(pixels + y * bytesPerLine + x * 4) & 0xffffff) === color) found += 1;
  }
  return found / (width * height);
}
const shows = (color) => until("a tela mudar", () => screenShare(color) > 0.5, 10_000).then(() => true, () => false);

/** Os processos do conteiner (menos o que pergunta): pid, linha de comando e ambiente. */
const processes = () =>
  JSON.parse(
    inside(`const fs = require("node:fs"); const out = [];
      for (const pid of fs.readdirSync("/proc").filter((n) => /^\\d+$/.test(n) && Number(n) !== process.pid)) {
        const read = (file) => { try { return fs.readFileSync("/proc/" + pid + "/" + file, "utf8").split("\\0").join(" "); } catch { return ""; } };
        out.push({ pid: Number(pid), cmd: read("cmdline"), env: read("environ") });
      }
      console.log(JSON.stringify(out));`),
  );
const pidsOf = (pattern) => processes().filter((entry) => pattern.test(entry.cmd)).map((entry) => entry.pid);
/** O processo principal do Chromium (os filhos dele levam `--type=`). */
const browserPid = () => processes().find((entry) => entry.cmd.startsWith("/usr/lib/chromium/chromium ") && !entry.cmd.includes("--type="))?.pid;
const xvfbPid = () => pidsOf(/^Xvfb /)[0];
const kill = (pid) => inside(`process.kill(${pid}, "SIGKILL")`);

/** As escutas (TCP em LISTEN e UDP sem par) que atendem fora do loopback, por porta. */
function exposedPorts() {
  return JSON.parse(
    inside(`const fs = require("node:fs"); const out = [];
      const loopback = (address) => /^[0-9A-F]{6}7F$/.test(address) || address === "00000000000000000000000001000000" || /^0000000000000000FFFF0000[0-9A-F]{6}7F$/.test(address);
      for (const [file, listening] of [["tcp", "0A"], ["tcp6", "0A"], ["udp", "07"], ["udp6", "07"]]) {
        for (const line of fs.readFileSync("/proc/net/" + file, "utf8").trim().split("\\n").slice(1)) {
          const [, local, , state] = line.trim().split(/\\s+/);
          const [address, port] = local.split(":");
          if (state === listening && !loopback(address)) out.push(file + ":" + parseInt(port, 16));
        }
      }
      console.log(JSON.stringify(out));`),
  );
}

/**
 * Quem olha a tela por `/v1/screen`: o aperto de mao RFB, a imagem que chega (32 bits, sem compressao) e o envio de mouse e teclado,
 * que o box tem de descartar. Recusa e `undefined`.
 */
async function viewScreen(token = screenToken()) {
  const socket = new WebSocket(`${base.replace("http", "ws")}/v1/screen`, ["binary"], { headers: { authorization: `Bearer ${token}` } });
  let buffer = Buffer.alloc(0);
  let closed = false;
  const states = [];
  // Os quadros de texto sao o controle; os binarios, o RFB.
  socket.on("message", (data, isBinary) => {
    if (isBinary) buffer = Buffer.concat([buffer, data]);
    else states.push(JSON.parse(data.toString()));
  });
  socket.on("close", () => (closed = true));
  const open = await new Promise((resolve) => {
    socket.on("open", () => resolve(true));
    socket.on("error", () => resolve(false));
  });
  if (!open) return undefined;
  const take = async (length) => {
    await until("os bytes da tela", () => buffer.length >= length || closed, 10_000);
    if (buffer.length < length) throw new Error("a tela fechou");
    const out = buffer.subarray(0, length);
    buffer = buffer.subarray(length);
    return out;
  };
  await take(12);
  socket.send(Buffer.from("RFB 003.008\n"));
  await take((await take(1))[0]);
  socket.send(Buffer.from([1]));
  await take(4);
  socket.send(Buffer.from([1]));
  const init = await take(24);
  const [width, height] = [init.readUInt16BE(0), init.readUInt16BE(2)];
  await take(init.readUInt32BE(20));
  // SetPixelFormat 32 bits `0x00RRGGBB` e SetEncodings so com o bruto.
  socket.send(Buffer.from([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]));
  socket.send(Buffer.from([2, 0, 0, 1, 0, 0, 0, 0]));
  const frame = Buffer.alloc(width * height * 4);
  const request = (incremental) => {
    const message = Buffer.alloc(10);
    message[0] = 3;
    message[1] = incremental;
    message.writeUInt16BE(width, 6);
    message.writeUInt16BE(height, 8);
    socket.send(message);
  };
  /** Pede e aplica uma atualizacao. */
  const update = async (incremental) => {
    request(incremental);
    const header = await take(4);
    if (header[0] !== 0) throw new Error(`mensagem ${header[0]} inesperada do x11vnc`);
    for (let index = 0; index < header.readUInt16BE(2); index += 1) {
      const area = await take(12);
      const [x, y, w, h, encoding] = [area.readUInt16BE(0), area.readUInt16BE(2), area.readUInt16BE(4), area.readUInt16BE(6), area.readInt32BE(8)];
      if (encoding !== 0) throw new Error(`codificacao ${encoding} inesperada`);
      const pixels = await take(w * h * 4);
      for (let row = 0; row < h; row += 1) pixels.copy(frame, ((y + row) * width + x) * 4, row * w * 4, (row + 1) * w * 4);
    }
  };
  await update(0);
  const share = (color) => {
    let found = 0;
    for (let offset = 0; offset < frame.length; offset += 4) if ((frame.readUInt32LE(offset) & 0xffffff) === color) found += 1;
    return found / (width * height);
  };
  return {
    width,
    height,
    share,
    /** Acompanha as mudancas ate a cor tomar a tela. */
    async follows(color) {
      const limit = Date.now() + 15_000;
      while (share(color) <= 0.5 && Date.now() < limit) await update(1);
      return share(color) > 0.5;
    },
    /** Um clique no meio da tela e uma tecla, como um cliente VNC mandaria. */
    input() {
      for (const buttons of [0, 1, 0]) {
        const pointer = Buffer.from([5, buttons, 0, 0, 0, 0]);
        pointer.writeUInt16BE(width >> 1, 2);
        pointer.writeUInt16BE(height >> 1, 4);
        socket.send(pointer);
      }
      for (const down of [1, 0]) socket.send(Buffer.from([4, down, 0, 0, 0, 0, 0, 0x61]));
    },
    closed: () => closed,
    close: () => socket.close(),
    /**
     * Fica pedindo a imagem, como um cliente de verdade: sem um pedido pendente o x11vnc segura o ponteiro ate a proxima entrada.
     * A imagem recebida e jogada fora.
     */
    watching() {
      const timer = setInterval(() => {
        buffer = Buffer.alloc(0);
        request(1);
      }, 50);
      return () => clearInterval(timer);
    },
    states,
    say: (message) => socket.send(JSON.stringify(message)),
    pointer(buttons, x, y) {
      const message = Buffer.from([5, buttons, 0, 0, 0, 0]);
      message.writeUInt16BE(x, 2);
      message.writeUInt16BE(y, 4);
      socket.send(message);
    },
    key(keysym, down) {
      const message = Buffer.from([4, down ? 1 : 0, 0, 0, 0, 0, 0, 0]);
      message.writeUInt32BE(keysym, 4);
      socket.send(message);
    },
  };
}

const SHIFT = 0xffe1;
const CONTROL_KEY = 0xffe3;
/** Digita como um cliente VNC: o keysym do caractere, com o Shift onde o teclado americano o pede. */
async function typeText(viewer, text) {
  for (const character of text) {
    const code = character.codePointAt(0);
    const keysym = code < 0x100 ? code : 0x01000000 + code;
    const shifted = /[A-Z!@#$%^&*()_+{}|:"<>?~]/.test(character);
    if (shifted) viewer.key(SHIFT, true);
    viewer.key(keysym, true);
    viewer.key(keysym, false);
    if (shifted) viewer.key(SHIFT, false);
    await sleep(60);
  }
}
async function clickAt(viewer, [x, y]) {
  for (const buttons of [0, 1, 0]) {
    viewer.pointer(buttons, x, y);
    await sleep(80);
  }
  await sleep(400);
}

/** A pessoa assume, entra com usuario e senha, rola e arrasta; o agente espera, e depois de reler usa a sessao dela. */
async function takeControl() {
  const run = (tool, args, key) => ran("run-k", "proj-k", tool, args, key);
  await run("browser_navigate", { url: page("/login") });
  // Onde cada coisa esta na tela inteira, para o cliente VNC clicar.
  const places = async () => {
    const found = await run("browser_evaluate", {
      function: "() => { const left = window.screenX + (window.outerWidth - window.innerWidth) / 2; const top = window.screenY + window.outerHeight - window.innerHeight - (window.outerWidth - window.innerWidth) / 2; return ['usuario', 'senha', 'entrar', 'arrasta'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return Math.round(left + r.x + r.width / 2) + ':' + Math.round(top + r.y + r.height / 2); }).join(' '); }",
    });
    return /(\d+:\d+(?: \d+:\d+){3})/.exec(found.text)[1].split(" ").map((point) => point.split(":").map(Number));
  };
  const [user, password, enter, drag] = await places();
  const snapshot = (await run("browser_snapshot")).text;
  const ref = /button "Entrar" \[ref=(\w+)\]/.exec(snapshot)?.[1];

  const viewer = await viewScreen();
  const unwatch = viewer.watching();
  viewer.say({ type: "control.take" });
  await until("o controle", () => viewer.states.at(-1)?.state === "controlling", 30_000);
  check(true, "a pessoa assume a tela");

  const waiting = () => fetch(`${base}/v1/runs/self/screen`, { headers: { authorization: `Bearer ${token("run-k", "proj-k")}` } }).then((response) => response.json());
  const blocked = call("run-k", "proj-k", "browser_click", { element: "Entrar", target: ref }, "run-k:clique");
  await until("o agente esperar", async () => (await waiting()).waiting === true, 10_000);
  const shell = await run("bash", { command: "echo segue" });
  check(shell.text.includes("segue"), "com a pessoa no controle, a ferramenta da tela espera e os comandos seguem");

  // Clica, digita com acentos, Ctrl+A e digita de novo por cima.
  await clickAt(viewer, user);
  await typeText(viewer, "errado");
  viewer.key(CONTROL_KEY, true);
  viewer.key(0x61, true);
  viewer.key(0x61, false);
  viewer.key(CONTROL_KEY, false);
  await sleep(200);
  await typeText(viewer, LOGIN.user);
  await clickAt(viewer, password);
  await typeText(viewer, LOGIN.password);
  // Arrasta (botao apertado enquanto o ponteiro anda, num ritmo de mouse) e rola (botao 5).
  viewer.pointer(0, drag[0] - 100, drag[1]);
  await sleep(200);
  viewer.pointer(1, drag[0] - 100, drag[1]);
  for (let step = 1; step <= 10; step += 1) {
    await sleep(30);
    viewer.pointer(1, drag[0] - 100 + step * 20, drag[1]);
  }
  await sleep(30);
  viewer.pointer(0, drag[0] + 100, drag[1]);
  await sleep(500);
  for (let turn = 0; turn < 3; turn += 1) {
    viewer.pointer(16, drag[0], drag[1]);
    viewer.pointer(0, drag[0], drag[1]);
    await sleep(100);
  }
  await sleep(1000);
  viewer.say({ type: "control.release" });
  await until("devolver", () => viewer.states.at(-1)?.state === "viewing", 10_000);
  const answer = await blocked;
  check(answer.isError && /leitura/.test(answer.text), "depois de devolver, o clique que esperou nao acontece: pede uma leitura nova");

  const looked = await run("browser_snapshot");
  check(/arrastou:(1[5-9]\d|2\d\d)/.test(looked.text), "a pessoa arrasta");
  const scrolled = (await run("browser_evaluate", { function: "() => String(window.scrollY)" })).text;
  check(!/"0"/.test(scrolled), "a pessoa rola");
  // A senha digitada e ainda nao enviada nao chega ao agente.
  check(!looked.text.includes(LOGIN.password), "a senha digitada nao aparece na leitura do agente");

  // Entra: assume de novo so para apertar o botao (a rolagem mudou o lugar dele).
  await run("browser_evaluate", { function: "() => window.scrollTo(0, 0)" });
  viewer.say({ type: "control.take" });
  await until("o controle", () => viewer.states.at(-1)?.state === "controlling", 30_000);
  await clickAt(viewer, enter);
  await sleep(1500);
  viewer.say({ type: "control.release" });
  await until("devolver", () => viewer.states.at(-1)?.state === "viewing", 10_000);
  const account = (await run("browser_snapshot")).text;
  check(account.includes(`Bem-vindo ${LOGIN.user}`), "a pessoa entra com usuario e senha (com acentos), e o agente ve a conta aberta");
  const cookie = (await run("browser_evaluate", { function: "() => document.cookie" })).text;
  check(cookie.includes("conta=ok"), "o agente usa a sessao que a pessoa abriu");
  unwatch();
  viewer.close();
  await control("release", "run-k", "proj-k");
}

/** O Chromium da imagem, sozinho e sem tela, com as restricoes do conteiner: a saida padrao e a de erro juntas. */
function headlessChromium(profile, ...flags) {
  const run = spawnSync("docker", ["exec", name, "chromium", "--headless=new", ...flags, `--user-data-dir=/tmp/${profile}`, "--disable-gpu", "--dump-dom", "data:text/html,<p>sonda</p>"], { encoding: "utf8", timeout: 60_000 });
  return `${run.stdout}${run.stderr}`;
}

/** O sandbox do proprio Chromium nao sobe aqui, e por isso o box do conteiner o desliga (config.ts, `browserSandbox`). */
function sandboxChecks() {
  check(
    /No usable sandbox/.test(headlessChromium("sonda-com-sandbox")),
    "sem --no-sandbox o Chromium nao sobe aqui (o seccomp e o AppArmor padrao barram o espaco de usuario); se passar a subir, ligue o sandbox",
  );
  check(headlessChromium("sonda-sem-sandbox", "--no-sandbox").includes("<p>sonda</p>"), "(com --no-sandbox a mesma sonda abre a pagina)");
}

/** O que e interno o navegador nao abre: o proxy de filtragem responde no lugar do destino. */
async function guardChecks() {
  const targets = [
    ["o loopback do proprio conteiner", `http://127.0.0.1:${JWKS_PORT}/`],
    ["a porta de depuracao do navegador", "http://127.0.0.1:9222/json/version"],
    ["o endereco de metadados", "http://169.254.169.254/latest/meta-data/"],
    ["o proprio conteiner pelo nome dele", `http://${name}:3800/health`],
    ["um redirecionamento para o loopback", page("/desvio")],
  ];
  for (const [what, url] of targets) {
    await call("run-a", "proj-a", "browser_navigate", { url });
    const body = (await ran("run-a", "proj-a", "browser_evaluate", { function: "() => document.documentElement.innerText" })).text;
    check(/Endereço recusado/.test(body), `o navegador nao abre ${what}`);
  }
}

/** O que uma execucao deixa em segundo plano (no grupo do shell e fora dele) acaba com ela, e so com ela. */
async function processChecks() {
  const background = (seconds) => ({ command: `setsid bash -c 'exec sleep ${seconds}' >/dev/null 2>&1 & bash -c 'exec sleep ${seconds}' >/dev/null 2>&1 & sleep 1` });
  const sleeping = (seconds) => pidsOf(new RegExp(`^sleep ${seconds}\\b`)).length;
  await ran("run-p", "proj-p", "bash", background(3333));
  await ran("run-q", "proj-q", "bash", background(4444));
  check(sleeping(3333) === 2 && sleeping(4444) === 2, "o comando deixa processos em segundo plano (antes do fim da execucao)");
  await control("release", "run-p", "proj-p");
  await until("os processos da execucao morrerem", () => sleeping(3333) === 0, 5000);
  check(sleeping(4444) === 2, "o fim da execucao mata os processos dela, e os de outra execucao continuam");
  await control("cancel", "run-q", "proj-q");
  await until("os processos da execucao cancelada morrerem", () => sleeping(4444) === 0, 5000);
  check(true, "o cancelamento mata os processos da execucao");
}

const cookiesShown = async (runId, projectId) => {
  await ran(runId, projectId, "browser_navigate", { url: page() });
  return (await ran(runId, projectId, "browser_evaluate", { function: "() => document.getElementById('quem').textContent" })).text;
};

try {
  docker("network", "create", "--subnet", PAGE_SUBNET, network);
  docker("run", "-d", "--name", pageContainer, "--network", network, "--network-alias", PAGE_HOST, "--read-only", "--cap-drop", "ALL", "--entrypoint", "node", image, "-e", PAGE_SERVER);
  const readyMs = await start("a");
  check(true, `tela pronta ${readyMs} ms depois do docker run (meta da spec, do pedido a tela: 20 s)`);
  await sleep(10_000);
  console.log(`     memoria com a tela parada: ${docker("stats", "--no-stream", "--format", "{{.MemUsage}}", name).trim()}`);
  check(exposedPorts().join() === "tcp:3800", `so a porta do box atende fora do loopback (${exposedPorts().join(", ")})`);

  const wrong = await fetch(`${base}/v1/runs/self/release`, { method: "POST", headers: { authorization: `Bearer ${token("run-a", "proj-a", "app-mcp")}` } });
  check(wrong.status === 401, `o token de outro destino (MCP do app) e recusado (${wrong.status})`);

  sandboxChecks();
  check(processes().find((entry) => entry.pid === browserPid())?.cmd.includes(" --no-sandbox "), "o Chromium da tela leva --no-sandbox no conteiner");
  await processChecks();
  await guardChecks();

  // O que o agente abre e o que esta na tela.
  await ran("run-a", "proj-a", "browser_navigate", { url: page("/entrar") });
  check(await shows(MAGENTA), "o browser_navigate muda a pagina da tela: a captura da tela inteira mostra a pagina");
  const shot = (await ran("run-a", "proj-a", "browser_take_screenshot")).text;
  const saved = /\((\.browser\/page-[^)]+\.png)\)/.exec(shot)?.[1];
  const seen = saved ? (await ran("run-a", "proj-a", "read", { path: saved })).content : [];
  check(seen.some((block) => block.type === "image" && block.mimeType === "image/png"), "o print do navegador fica no projeto e o `read` o devolve como imagem");

  // Uma aba nova aberta pela pagina fica visivel; a acao seguinte do agente volta a mostrar a aba em que ele esta.
  await ran("run-a", "proj-a", "browser_evaluate", { function: "() => { window.open('/verde'); return 1; }" });
  check(await shows(GREEN), "a aba nova aparece na tela");
  const again = await call("run-a", "proj-a", "browser_take_screenshot");
  check(!again.isError && (await shows(MAGENTA)), "a acao do agente traz a aba dele para a frente (e o print de uma aba escondida nao trava)");

  // Ver a tela (ADR 0065): so com a credencial da tela, a imagem acompanha o navegador e nada do que se manda chega a ele.
  check((await viewScreen(token("run-a", "proj-a"))) === undefined, "o token de uma execucao nao abre a tela");
  const viewer = await viewScreen();
  check(viewer !== undefined && viewer.width === 1440 && viewer.share(MAGENTA) > 0.5, "a credencial da tela abre a tela 1440x900, com o que o agente abriu");
  await ran("run-a", "proj-a", "browser_navigate", { url: page("/verde") });
  check(await viewer.follows(GREEN), "quem olha acompanha o que o agente faz no navegador");
  const hits = () => ran("run-a", "proj-a", "browser_evaluate", { function: "() => String(window.hits)" }).then((result) => result.text);
  await ran("run-a", "proj-a", "browser_evaluate", { function: "() => { window.hits = 0; for (const type of ['mousedown', 'mousemove', 'keydown']) addEventListener(type, () => { window.hits += 1; }); return 1; }" });
  viewer.input();
  await sleep(1500);
  check(/"0"|\b0\b/.test(await hits()), "o mouse e o teclado mandados por quem olha nao chegam a pagina");
  await ran("run-a", "proj-a", "browser_press_key", { key: "a" });
  check(!/"0"|\b0\b/.test(await hits()), "(a pagina conta tecla: a do agente chega)");
  await ran("run-a", "proj-a", "browser_navigate", { url: page() });
  const oldVnc = pidsOf(/x11vnc /)[0];
  kill(oldVnc);
  await until("o x11vnc voltar", () => pidsOf(/x11vnc /)[0] !== undefined && pidsOf(/x11vnc /)[0] !== oldVnc, 20_000);
  await until("quem olhava ser solto", () => viewer.closed(), 10_000);
  await sleep(1000);
  const reopened = await viewScreen();
  check(reopened !== undefined && reopened.share(MAGENTA) > 0.5, "o x11vnc volta sozinho e quem reconecta ve a tela");
  reopened?.close();

  // A posse da tela.
  const refused = await call("run-b", "proj-b", "browser_snapshot");
  check(refused.isError && /tela.*run-a/.test(refused.text), "outra execucao recebe o motivo enquanto a tela esta em uso");

  // Um navegador so.
  const first = browserPid();
  await control("release", "run-a", "proj-a");
  const seenByB = await cookiesShown("run-b", "proj-b");
  check(seenByB.includes("ninguem") === false, "a execucao seguinte, de outro projeto, encontra o mesmo perfil (o login da anterior)");
  await control("cancel", "run-b", "proj-b");
  check(first !== undefined && browserPid() === first, "release e cancel nao fecham o navegador");

  // O navegador cai e volta sozinho.
  let since = Date.now();
  kill(first);
  await until("o navegador voltar", async () => browserPid() !== undefined && browserPid() !== first && (await health())?.screen === "ready", 20_000);
  const browserBack = Date.now() - since;
  await ran("run-c", "proj-c", "browser_navigate", { url: page() });
  check(await shows(MAGENTA), `o navegador volta sozinho (${browserBack} ms) e o agente segue usando a tela`);

  // A sessao grafica cai no meio de um comando: ela volta, e o comando e o diario seguem.
  const oldX = xvfbPid();
  const command = { command: "echo x >> vezes.txt; sleep 8; echo terminou; wc -l < vezes.txt" };
  const long = call("run-c", "proj-c", "bash", command, "run-c:longo");
  await sleep(2000);
  since = Date.now();
  kill(oldX);
  await until("a sessao grafica voltar", async () => xvfbPid() !== undefined && xvfbPid() !== oldX && (await health())?.screen === "ready", 20_000);
  const sessionBack = Date.now() - since;
  const finished = await long;
  const repeated = await call("run-c", "proj-c", "bash", command, "run-c:longo");
  check(!finished.isError && /terminou\n1/.test(finished.text), `a sessao grafica volta sozinha (${sessionBack} ms) sem derrubar o comando em andamento`);
  check(repeated.text === finished.text, "o diario responde a chamada repetida sem rodar de novo");
  await ran("run-c", "proj-c", "browser_navigate", { url: page("/entrar") });
  check(await shows(MAGENTA), "a tela volta a mostrar o que o agente abre");

  // A tela inteira pelas `desktop_*`, depois da volta da sessao grafica (o D-Bus e o AT-SPI voltam com ela).
  await ran("run-c", "proj-c", "browser_navigate", { url: page("/formulario") });
  const desktop = (tool, args) => ran("run-c", "proj-c", tool, args);
  const snapshot = (await desktop("desktop_snapshot", { app: "chromium" })).text;
  check(snapshot.includes("Enviar teste") && snapshot.includes("Campo de teste"), "o desktop_snapshot le a pagina na arvore de acessibilidade");
  const refOf = async (label) => /"ref_id":"(@[^"]+)"/.exec((await desktop("desktop_find", { app: "chromium", name: label })).text)?.[1];
  await desktop("desktop_type", { ref_id: await refOf("Campo de teste"), text: "ação" });
  await desktop("desktop_click", { ref_id: await refOf("Enviar teste") });
  const effect = (await desktop("browser_snapshot")).text;
  check(effect.includes("clicado:ação"), "o desktop_type digita e o desktop_click clica: o browser_snapshot mostra o efeito");
  const full = (await desktop("desktop_screenshot")).text;
  const image_ = /`(\.browser\/screen-[^`]+\.png)`/.exec(full)?.[1];
  const shown = image_ ? (await desktop("read", { path: image_ })).content : [];
  check(shown.some((block) => block.type === "image" && block.mimeType === "image/png") && full.length < 500, "o print da tela inteira volta como imagem pelo `read`, e so por ele");
  const blocked = await call("run-z", "proj-z", "desktop_snapshot", { app: "chromium" });
  check(blocked.isError && /tela.*run-c/.test(blocked.text), "a posse da tela vale para as `desktop_*`");

  // O segredo do box nao chega aos processos da tela.
  const screen = processes().filter((entry) => /Xvfb|openbox|chromium|x11vnc|dbus-daemon|at-spi|agent-desktop/.test(entry.cmd));
  // O ambiente dos tres principais tem de ser legivel (senao a prova nao valeria nada). O Chromium escreve o titulo por cima do proprio
  // `environ`: o ambiente com que ele subiu e o do `chrome_crashpad_handler`, que ele lanca antes disso.
  const mains = [xvfbPid(), pidsOf(/^(\/usr\/bin\/)?openbox/)[0], pidsOf(/chrome_crashpad_handler/)[0]].map((pid) => screen.find((entry) => entry.pid === pid));
  check(mains.every((entry) => entry?.env.includes("DISPLAY=:99")), "o ambiente do Xvfb, do openbox e do Chromium foi lido");
  check(screen.some((entry) => /agent-desktop/.test(entry.cmd) && entry.env.includes("DBUS_SESSION_BUS_ADDRESS")), "o ambiente do agent-desktop foi lido");
  check(screen.every((entry) => !/AGENT_BOX_AUTH_JWKS_URL|AGENT_BOX_OWNER_USER_ID|OP_SERVICE_ACCOUNT_TOKEN/.test(entry.env)), `os ${screen.length} processos da tela nao tem o ambiente do box no processo`);
  check(exposedPorts().join() === "tcp:3800", `depois do uso, so a porta do box atende fora do loopback (${exposedPorts().join(", ")})`);

  // O conteiner e trocado, o volume fica.
  await ran("run-c", "proj-c", "bash", { command: 'echo meu > "$HOME/nota.txt"; echo codigo > app.txt' });
  await control("release", "run-c", "proj-c");
  await takeControl();
  since = Date.now();
  docker("stop", name);
  console.log(`     o conteiner parou em ${Date.now() - since} ms`);
  const exit = docker("inspect", "--format", "{{.State.ExitCode}}", name).trim();
  check(exit === "0", `o box sai limpo no SIGTERM (codigo ${exit})`);
  docker("rm", name);
  const secondReady = await start("b");
  check(true, `tela pronta no conteiner seguinte em ${secondReady} ms`);
  // Pausar e acordar (ADR 0064) e isto: o conteiner sai, outro sobe com o mesmo volume. A medicao soma a partida ate a tela pronta
  // e o primeiro quadro que chega a quem olha; o cluster (agendar o pod e as sondas) fica fora dela.
  since = Date.now();
  const woken = await viewScreen();
  check(woken !== undefined, `do acordar ao primeiro quadro da tela: ${secondReady + Date.now() - since} ms (meta da spec: 20 s)`);
  woken?.close();
  const resumed = (await ran("run-c", "proj-c", "bash", { command: 'cat "$HOME/nota.txt" app.txt' })).text;
  check(resumed.includes("meu") && resumed.includes("codigo"), "o arquivo da pasta pessoal da execucao e o do projeto continuam la");
  await control("release", "run-c", "proj-c");
  const other = (await ran("run-d", "proj-c", "bash", { command: 'cat "$HOME/nota.txt" 2>/dev/null || echo sem-nota; cat app.txt' })).text;
  check(other.includes("sem-nota") && other.includes("codigo"), "outra execucao tem a propria pasta pessoal no terminal, e o mesmo projeto");
  const logged = await cookiesShown("run-d", "proj-c");
  check(logged.includes("login=ana"), "o login da pagina de teste continua la");
  check(logged.includes("sessao=viva"), "o login de sessao (sem prazo) tambem continua la");
  console.log(`     pico de processos e threads: ${docker("exec", name, "sh", "-c", "cat /sys/fs/cgroup/pids.peak 2>/dev/null || cat /sys/fs/cgroup/pids.current").trim()} (teto: ${PIDS_LIMIT})`);
} catch (error) {
  console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  console.log(docker("logs", "--tail", "30", name));
  process.exitCode = 1;
} finally {
  for (const container of [...containers, pageContainer]) {
    try {
      docker("rm", "-f", container);
    } catch {
      // Ja removido.
    }
  }
  try {
    docker("network", "rm", network);
  } catch {
    // Nao chegou a ser criada.
  }
  try {
    rmSync(volume, { recursive: true, force: true });
  } catch {
    console.log(`     sobrou a pasta temporaria do volume: ${volume}`);
  }
}
