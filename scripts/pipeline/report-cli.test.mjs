// `run.mjs` de ponta a ponta, so nos modos que NAO implantam, contra um repositorio git temporario e uma API falsa que
// nao pode receber nada. Nunca roda o pipeline de verdade: `--dry-run` nao executa etapa alguma e `--if-changed` sai
// antes de qualquer uma (BRAID_DEPLOY_HOST aponta para um endereco que nao resolve, por garantia).

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const RUN = fileURLToPath(new URL("./run.mjs", import.meta.url));
const KEY = "bdk_PLANTED-secret_key0123456789";

const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=teste", "-c", "user.email=teste@example.test", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function repository() {
  const root = mkdtempSync(join(tmpdir(), "braid-run-"));
  const origin = join(root, "origin.git");
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", origin]);
  const work = join(root, "work");
  execFileSync("git", ["clone", "--quiet", origin, work], { stdio: "ignore" });
  writeFileSync(join(work, "arquivo.txt"), "oi\n");
  git(work, "add", ".");
  git(work, "commit", "--quiet", "--no-gpg-sign", "-m", "primeiro");
  git(work, "push", "--quiet", "origin", "HEAD:main");
  const mainRoot = join(root, "main-root");
  execFileSync("git", ["clone", "--quiet", origin, mainRoot], { stdio: "ignore" });
  return {
    root,
    mainRoot,
    clone: join(root, "clone"),
    sha: git(work, "rev-parse", "HEAD"),
    done: () => rmSync(root, { recursive: true, force: true }),
  };
}

async function silentApi() {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.writeHead(200).end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function runPipeline(args, repo, api) {
  const env = {};
  // Nada do ambiente real passa: nem o 1Password, nem um destino de relato da maquina de quem roda o teste.
  for (const [name, value] of Object.entries(process.env)) if (!/^(OP_|DEPLOY_REPORT_)/.test(name)) env[name] = value;
  Object.assign(env, {
    BRAID_MAIN_ROOT: repo.mainRoot,
    BRAID_PIPELINE_DIR: repo.clone,
    BRAID_DEPLOY_HOST: "x.invalid",
    BRAID_PIPELINE_OPEN: "0",
    DEPLOY_REPORT_API_URL: api.url,
    DEPLOY_REPORT_DEVICE_KEY: KEY,
  });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUN, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const guard = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`o run.mjs nao saiu no prazo\n${stdout}\n${stderr}`));
    }, 60_000);
    child.on("close", (code) => {
      clearTimeout(guard);
      resolve({ code, stdout, stderr });
    });
  });
}

test("--dry-run mostra o plano e nao toca a API do relato", async () => {
  const repo = repository();
  const api = await silentApi();
  try {
    const { code, stdout, stderr } = await runPipeline(["--dry-run"], repo, api);
    assert.equal(code, 0, stderr);
    assert.match(stdout, /deploy: ssh /);
    assert.deepEqual(api.requests, []);
  } finally {
    await api.close();
    repo.done();
  }
});

test("--if-changed sem commit novo sai calado e nao toca a API do relato", async () => {
  const repo = repository();
  const api = await silentApi();
  try {
    const stateDir = join(repo.mainRoot, ".git", "braid-pipeline");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "implantado"), `${repo.sha}\n`);
    const { code, stdout, stderr } = await runPipeline(["--if-changed"], repo, api);
    assert.equal(code, 0, stderr);
    assert.equal(stdout.trim(), "");
    assert.doesNotMatch(stderr, /relato/);
    assert.deepEqual(api.requests, []);
  } finally {
    await api.close();
    repo.done();
  }
});
