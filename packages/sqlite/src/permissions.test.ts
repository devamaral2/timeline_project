import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SqliteDatabase } from "./database";
import type { Migration } from "./migrate";
import { openMigratedDatabase, openUpToDateDatabase } from "./open";
import { sql } from "./sql";

// O processo que nao e dono do arquivo (a raiz do volume em producao e do root): o `chmod` falha com EPERM.
const owner = vi.hoisted(() => ({ foreign: undefined as string | undefined }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const chmodSync = (path: Parameters<typeof fs.chmodSync>[0], mode: Parameters<typeof fs.chmodSync>[1]) => {
    if (String(path) === owner.foreign) throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
    return fs.chmodSync(path, mode);
  };
  return { ...fs, chmodSync };
});

const first: Migration = { name: "0000_first.sql", sql: "CREATE TABLE notes (text TEXT)" };
const broken: Migration = { name: "0001_broken.sql", sql: "INSERT INTO missing VALUES (1)" };

const mode = (path: string) => (statSync(path).mode & 0o7777).toString(8);

describe("o acesso aos arquivos do banco", () => {
  let dir: string;
  let folder: string;
  let path: string;
  let umask: number;

  beforeEach(() => {
    // A mascara comum, que deixaria tudo legivel por outros: a protecao nao pode depender da mascara de quem sobe o servico.
    umask = process.umask(0o022);
    dir = mkdtempSync(join(tmpdir(), "sqlite-modes-"));
    folder = join(dir, "data");
    path = join(folder, "app.sqlite");
  });
  afterEach(() => {
    owner.foreign = undefined;
    process.umask(umask);
    rmSync(dir, { recursive: true, force: true });
  });

  /** Cada arquivo da pasta com o modo dele. */
  const modes = () => Object.fromEntries(readdirSync(folder).sort().map((file) => [file, mode(join(folder, file))]));

  it("um banco novo, os auxiliares e a pasta nascem so do dono", async () => {
    const database = openMigratedDatabase(path, { migrations: [first] });
    await database.execute(sql`INSERT INTO notes (text) VALUES ('a')`);

    expect(mode(folder)).toBe("700");
    expect(modes()).toEqual({ "app.sqlite": "600", "app.sqlite-shm": "600", "app.sqlite-wal": "600" });
    database.close();
  });

  it("corrige na abertura o que ja existia com outro modo, inclusive auxiliares e copias", () => {
    openMigratedDatabase(path, { migrations: [first] }).close();
    // Um segundo processo no ar deixa `-wal` e `-shm` no disco.
    const running = SqliteDatabase.open(path);
    const copies = ["app.sqlite.antes-de-0001_old.sqlite", "app.sqlite.antes-de-0001_old-ultima.sqlite"];
    for (const file of copies) writeFileSync(join(folder, file), "copia");
    mkdirSync(join(folder, "guardado-20261201T000000Z"));
    writeFileSync(join(folder, "guardado-20261201T000000Z", "app.sqlite"), "banco de antes da volta");
    for (const file of readdirSync(folder)) chmodSync(join(folder, file), 0o664);
    chmodSync(join(folder, "guardado-20261201T000000Z"), 0o775);
    chmodSync(folder, 0o775);

    const database = openUpToDateDatabase(path, { migrations: [first] });

    expect(mode(folder)).toBe("700");
    expect(mode(join(folder, "guardado-20261201T000000Z"))).toBe("700");
    expect(mode(join(folder, "guardado-20261201T000000Z", "app.sqlite"))).toBe("600");
    expect(modes()).toMatchObject({
      "app.sqlite": "600",
      "app.sqlite-shm": "600",
      "app.sqlite-wal": "600",
      "app.sqlite.antes-de-0001_old.sqlite": "600",
      "app.sqlite.antes-de-0001_old-ultima.sqlite": "600",
    });
    database.close();
    running.close();
  });

  it("a copia que fica de uma migration que falha e a de `backupTo` tambem sao so do dono", async () => {
    openMigratedDatabase(path, { migrations: [first] }).close();
    expect(() => openMigratedDatabase(path, { migrations: [first, broken] })).toThrow(/missing/);
    expect(() => openMigratedDatabase(path, { migrations: [first, broken] })).toThrow(/missing/);
    const database = openMigratedDatabase(path, { migrations: [first] });
    await database.backupTo(join(folder, "fora", "copia.sqlite"));
    database.close();

    expect(mode(join(folder, "app.sqlite.antes-de-0001_broken.sqlite"))).toBe("600");
    expect(mode(join(folder, "app.sqlite.antes-de-0001_broken-ultima.sqlite"))).toBe("600");
    expect(mode(join(folder, "fora"))).toBe("700");
    expect(mode(join(folder, "fora", "copia.sqlite"))).toBe("600");
  });

  it("quando o processo nao e dono, registra e segue", async () => {
    openMigratedDatabase(path, { migrations: [first] }).close();
    chmodSync(folder, 0o777);
    owner.foreign = folder;
    const log: string[] = [];

    const database = openUpToDateDatabase(path, { migrations: [first], log: (message) => log.push(message) });
    await database.execute(sql`INSERT INTO notes (text) VALUES ('a')`);

    expect(await database.all(sql`SELECT text FROM notes`)).toEqual([{ text: "a" }]);
    expect(log).toEqual([expect.stringContaining(folder)]);
    expect(log[0]).toContain("EPERM");
    expect(mode(path)).toBe("600");
    database.close();
  });
});
