// O link de login das worktrees posta em `/api/session/login` por fora do navegador: ele precisa se apresentar como o
// proprio app (ADR 0083), senao o web o recusa e a app abre deslogada.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "login-link.mjs");

test("o login vai com a origem do proprio web, corpo JSON, e os cookies voltam ao navegador", async (t) => {
  const received = [];
  const web = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push({ path: req.url, headers: req.headers, body: JSON.parse(body) });
      res.writeHead(200, { "set-cookie": "braid_access=a; Path=/" });
      res.end("{}");
    });
  });
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  t.after(() => web.close());
  const { port } = web.address();

  const linkFile = join(mkdtempSync(join(tmpdir(), "login-link-")), "link");
  const child = spawn(process.execPath, [SCRIPT, String(port), linkFile], {
    env: { ...process.env, ADMIN_PASSWORD: "senha-de-teste" },
    stdio: "ignore",
  });
  t.after(() => child.kill());

  let link = "";
  for (let attempt = 0; attempt < 100 && !link; attempt += 1) {
    await sleep(50);
    try {
      link = readFileSync(linkFile, "utf8").trim();
    } catch {
      // Ainda nao gravou.
    }
  }
  const visit = await fetch(link.replace("localhost", "127.0.0.1"), { redirect: "manual" });

  assert.equal(visit.status, 302);
  assert.match(visit.headers.get("set-cookie"), /braid_access=a/);
  assert.equal(received[0].path, "/api/session/login");
  assert.equal(received[0].headers.origin, `http://${received[0].headers.host}`);
  assert.equal(received[0].headers["content-type"], "application/json");
});
