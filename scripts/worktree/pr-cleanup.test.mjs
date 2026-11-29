import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { findAppProcesses, selectAppProcesses, stopAppProcesses } from "./dev-processes.mjs";
import {
  closedPullRequest,
  parseWorktrees,
  readOpenSessions,
  readOpenT3Threads,
  removalBlocker,
  sessionsUsing,
} from "./pr-cleanup.mjs";

const DIR = "/repo/.claude/worktrees/a";
const proc = (pid, ppid, command, cwd = DIR) => ({ pid, ppid, command, cwd });
const pids = (processes, dir = DIR, options) =>
  selectAppProcesses(processes, dir, options).map((entry) => entry.pid).sort((a, b) => a - b);

test("picks the dev application and everything it spawned", () => {
  const processes = [
    proc(10, 1, "pnpm dev"),
    proc(11, 10, "node scripts/onepassword/exec.mjs turbo run dev"),
    proc(12, 11, "sh -c trap '' INT TERM HUP"),
    proc(20, 1, "next-server (v16.3.2)", `${DIR}/apps/web`),
    proc(21, 20, `node ${DIR}/apps/web/.next/dev/build/chunks/postcss.js`, `${DIR}/apps/web`),
    proc(30, 1, `node ${DIR}/apps/api/node_modules/.bin/../tsx/dist/cli.mjs watch src/main.ts`, `${DIR}/apps/api`),
    proc(40, 1, `/mise/node --require ${DIR}/tsx/dist/preflight.cjs --import file://${DIR}/tsx/dist/loader.mjs src/main.ts`),
    proc(50, 1, "node scripts/dev.mjs", `${DIR}/apps/mcp`),
    proc(60, 1, "/home/u/mise/bin/pnpm run dev", `${DIR}/apps/mcp`),
  ];
  assert.deepEqual(pids(processes), [10, 11, 12, 20, 21, 30, 40, 50, 60]);
});

test("spares the Claude session, shells and editors inside the worktree", () => {
  const processes = [
    proc(1000, 1, "/home/u/.config/Claude/claude-code/2.1/claude --output-format stream-json"),
    proc(1001, 1000, "bash -c pnpm dev"),
    proc(1002, 1000, "node /home/u/mcp-server/index.js"),
    proc(1003, 1, "vim notes about pnpm dev"),
    proc(1004, 1, "pnpm test"),
  ];
  assert.deepEqual(pids(processes), []);
});

test("never reaches into another worktree, nested or sibling", () => {
  const processes = [
    proc(10, 1, "pnpm dev", "/repo"),
    proc(20, 1, "pnpm dev", DIR),
    proc(30, 1, "pnpm dev", `${DIR}-2`),
  ];
  assert.deepEqual(pids(processes, "/repo", { nested: [DIR, `${DIR}-2`] }), [10]);
  assert.deepEqual(pids(processes), [20]);
});

test("never selects the caller", () => {
  assert.deepEqual(pids([proc(10, 1, "pnpm dev")], DIR, { spared: new Set([10]) }), []);
});

test("stops a real process tree by directory, without lsof or a pid file", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "braid-cleanup-")));
  mkdirSync(join(dir, "scripts"));
  // Mesma linha de comando do MCP em desenvolvimento, com um filho proprio.
  writeFileSync(
    join(dir, "scripts/dev.mjs"),
    'import { spawn } from "node:child_process";\nspawn("sleep", ["60"]);\nsetInterval(() => {}, 1000);\n',
  );
  const app = spawn("node", ["scripts/dev.mjs"], { cwd: dir, stdio: "ignore" });
  const bystander = spawn("sleep", ["60"], { cwd: dir, stdio: "ignore" });
  try {
    for (let attempt = 0; findAppProcesses(dir).length < 2 && attempt < 50; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(await stopAppProcesses(dir), 2);
    assert.equal(findAppProcesses(dir).length, 0);
    assert.equal(bystander.exitCode, null);
    assert.equal(bystander.signalCode, null);
  } finally {
    app.kill("SIGKILL");
    bystander.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reads worktrees from git porcelain output", () => {
  const output = [
    "worktree /repo\nHEAD aaa\nbranch refs/heads/main",
    "worktree /repo/.claude/worktrees/a\nHEAD bbb\ndetached",
    "worktree /repo/.worktrees/b c\nHEAD ccc\nbranch refs/heads/feat/b\nlocked agent running\n",
  ].join("\n\n");
  assert.deepEqual(parseWorktrees(output), [
    { path: "/repo", head: "aaa", locked: false },
    { path: "/repo/.claude/worktrees/a", head: "bbb", locked: false },
    { path: "/repo/.worktrees/b c", head: "ccc", locked: true },
  ]);
});

test("matches a pull request only by its head commit, and only when closed", () => {
  const merged = { number: 1, state: "MERGED", headRefOid: "aaa" };
  const closed = { number: 2, state: "CLOSED", headRefOid: "bbb" };
  const open = { number: 3, state: "OPEN", headRefOid: "ccc" };
  const all = [merged, closed, open];
  assert.equal(closedPullRequest("aaa", all), merged);
  assert.equal(closedPullRequest("bbb", all), closed);
  assert.equal(closedPullRequest("ccc", all), undefined);
  assert.equal(closedPullRequest("commit-novo", all), undefined);
  assert.equal(closedPullRequest("aaa", [...all, { number: 4, state: "OPEN", headRefOid: "aaa" }]), undefined);
});

test("keeps a worktree that is locked, dirty or in use", () => {
  const free = { locked: false, dirty: false, occupants: [], openSessions: [] };
  assert.equal(removalBlocker(free), undefined);
  assert.match(removalBlocker({ ...free, locked: true }), /travada/);
  assert.match(removalBlocker({ ...free, dirty: true }), /nao commitadas/);
  assert.match(removalBlocker({ ...free, openSessions: ["Chat"] }), /Chat/);
  assert.match(removalBlocker({ ...free, occupants: [42] }), /42/);
});

test("finds only the chats that are not archived", () => {
  const root = mkdtempSync(join(tmpdir(), "braid-sessions-"));
  try {
    mkdirSync(join(root, "account/org"), { recursive: true });
    const save = (id, data) => writeFileSync(join(root, `account/org/local_${id}.json`), JSON.stringify(data));
    save("1", { title: "aberto", cwd: `${DIR}/apps/web`, isArchived: false });
    save("2", { title: "arquivado", cwd: DIR, isArchived: true });
    save("3", { sessionId: "local_3", cwd: "/repo", worktreePath: DIR });
    save("4", { title: "vizinha", cwd: `${DIR}-2` });
    assert.deepEqual(sessionsUsing(readOpenSessions(root), DIR).sort(), ["aberto", "local_3"]);
    assert.deepEqual(readOpenSessions(join(root, "nao-existe")), []);
    writeFileSync(join(root, "account/org/local_quebrado.json"), "{");
    assert.throws(() => readOpenSessions(root), SyntaxError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("finds only the T3 Code threads that are still open", () => {
  const root = mkdtempSync(join(tmpdir(), "braid-t3-"));
  const database = join(root, "statev2.sqlite");
  try {
    const db = new DatabaseSync(database);
    db.exec(
      "CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT, title TEXT, archived_at TEXT, deleted_at TEXT, payload_json TEXT)",
    );
    const insert = db.prepare("INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?)");
    const save = (title, payload, { archived = null, deleted = null } = {}) =>
      insert.run(title, title, archived, deleted, JSON.stringify(payload));
    save("aberta", { worktreePath: DIR, settledOverride: null });
    save("reaberta", { worktreePath: DIR, settledOverride: "active" });
    save("sem campo", { worktreePath: DIR });
    save("encerrada", { worktreePath: DIR, settledOverride: "settled" });
    save("arquivada", { worktreePath: DIR }, { archived: "2026-11-29" });
    save("apagada", { worktreePath: DIR }, { deleted: "2026-11-29" });
    save("vizinha", { worktreePath: `${DIR}-2` });
    save("modo local", { worktreePath: null });
    db.close();
    assert.deepEqual(sessionsUsing(readOpenT3Threads(database), DIR).sort(), ["aberta", "reaberta", "sem campo"]);
    assert.deepEqual(readOpenT3Threads(join(root, "nao-existe.sqlite")), []);
    new DatabaseSync(join(root, "outro-esquema.sqlite")).close();
    assert.throws(() => readOpenT3Threads(join(root, "outro-esquema.sqlite")), /no such table/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
