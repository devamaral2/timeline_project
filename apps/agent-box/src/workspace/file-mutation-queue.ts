/**
 * Ported from @earendil-works/pi-coding-agent@1.9.1, dist/core/tools/file-mutation-queue.js (MIT License,
 * Copyright (c) Mario Zechner and the pi contributors). Adapted to TypeScript; behavior unchanged.
 */
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";

const queues = new Map<string, Promise<void>>();
let registrationQueue: Promise<unknown> = Promise.resolve();

const isMissingPath = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR");

/** The key of a file's queue: its real path, so a symlink and its target share one. A missing file is its own path. */
async function queueKey(filePath: string): Promise<string> {
  const resolved = resolve(filePath);
  try {
    return await realpath(resolved);
  } catch (error) {
    if (isMissingPath(error)) return resolved;
    throw error;
  }
}

/** Runs `fn` after every earlier operation on the same file. Operations on different files run in parallel. */
export async function withFileMutationQueue<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const registration = registrationQueue.then(async () => {
    const key = await queueKey(filePath);
    const current = queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((done) => {
      release = done;
    });
    const chained = current.then(() => next);
    queues.set(key, chained);
    return { key, current, chained, release };
  });
  registrationQueue = registration.then(
    () => undefined,
    () => undefined,
  );
  const { key, current, chained, release } = await registration;
  await current;
  try {
    return await fn();
  } finally {
    release();
    if (queues.get(key) === chained) queues.delete(key);
  }
}
