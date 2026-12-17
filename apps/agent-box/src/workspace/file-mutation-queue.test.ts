import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withFileMutationQueue } from "./file-mutation-queue";

let dir: string;
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "ws-queue-")));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("a fila de escrita por arquivo", () => {
  it("duas operacoes no mesmo arquivo rodam uma depois da outra, na ordem de chegada", async () => {
    const log: string[] = [];
    const op = (name: string, ms: number) => async () => {
      log.push(`${name}:inicio`);
      await sleep(ms);
      log.push(`${name}:fim`);
    };
    const file = join(dir, "a.txt");

    await Promise.all([withFileMutationQueue(file, op("1", 40)), withFileMutationQueue(file, op("2", 1))]);

    expect(log).toEqual(["1:inicio", "1:fim", "2:inicio", "2:fim"]);
  });

  it("arquivos diferentes rodam em paralelo", async () => {
    const log: string[] = [];
    const op = (name: string) => async () => {
      log.push(`${name}:inicio`);
      await sleep(30);
      log.push(`${name}:fim`);
    };

    await Promise.all([withFileMutationQueue(join(dir, "a"), op("a")), withFileMutationQueue(join(dir, "b"), op("b"))]);

    expect(log.slice(0, 2).sort()).toEqual(["a:inicio", "b:inicio"]);
  });

  it("um symlink e o arquivo dele compartilham a mesma fila", async () => {
    await mkdir(join(dir, "real"));
    await writeFile(join(dir, "real/x.txt"), "x");
    await symlink(join(dir, "real/x.txt"), join(dir, "link.txt"));
    const log: string[] = [];

    await Promise.all([
      withFileMutationQueue(join(dir, "real/x.txt"), async () => {
        log.push("1:inicio");
        await sleep(30);
        log.push("1:fim");
      }),
      withFileMutationQueue(join(dir, "link.txt"), async () => {
        log.push("2:inicio");
      }),
    ]);

    expect(log).toEqual(["1:inicio", "1:fim", "2:inicio"]);
  });

  it("uma operacao que falha nao trava a fila", async () => {
    const file = join(dir, "a.txt");
    const failing = withFileMutationQueue(file, async () => {
      throw new Error("boom");
    });
    const next = withFileMutationQueue(file, async () => "ok");

    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ok");
  });
});
