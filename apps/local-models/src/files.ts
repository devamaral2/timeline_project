import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Onde o programa guarda tudo o que e dele: uma pasta so, que a remocao apaga inteira. */
export interface Folders {
  root: string;
  config: string;
  state: string;
  models: string;
  engine: string;
  chats: string;
}

export function foldersAt(root: string): Folders {
  return { root, config: join(root, "config.json"), state: join(root, "state.json"), models: join(root, "models"), engine: join(root, "engine"), chats: join(root, "chats") };
}

export const defaultRoot = (env: NodeJS.ProcessEnv = process.env): string =>
  join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "candeia-modelos");

/** Grava por troca de nome (nunca meio arquivo), so para o dono ler: aqui ha a chave e as conversas da pessoa. */
export async function writePrivate(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const next = `${path}.${randomUUID()}`;
  try {
    await writeFile(next, JSON.stringify(value), { mode: 0o600, flush: true });
    await rename(next, path);
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
}

/** O JSON de um arquivo; `null` quando ele nao existe ou nao se le. */
export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Uma escrita atras da outra: duas gravacoes do mesmo arquivo nunca se cruzam. */
export class Serial {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
