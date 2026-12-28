import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { sleep } from "./files";

export interface DownloadRequest {
  url: string;
  /** Onde o arquivo fica depois de conferido; enquanto baixa, ele se chama `<path>.part`. */
  path: string;
  bytes: number;
  sha256: string;
}

export interface DownloadOptions {
  signal: AbortSignal;
  progress?: (bytes: number) => void;
  fetchImpl?: typeof fetch;
  freeBytes?: (folder: string) => Promise<number>;
  /** Aceita `http:` (so os testes, contra um servidor local). */
  insecure?: boolean;
  retryMs?: number;
  stallMs?: number;
}

/** `no_space`: nao cabe no disco; `failed`: a rede, o servidor ou a conferencia; `stopped`: a pessoa parou. */
export class DownloadError extends Error {
  constructor(readonly reason: "no_space" | "failed" | "stopped", detail: string) {
    super(detail);
    this.name = "DownloadError";
  }
}

/** Uma recusa do servidor que nao muda ao tentar de novo. */
class FinalError extends DownloadError {}

const RESERVE_BYTES = 256 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MAX_ATTEMPTS = 6;

export const partOf = (path: string): string => `${path}.part`;
export const sizeOf = async (path: string): Promise<number> => (await stat(path).catch(() => null))?.size ?? 0;
const freeBytesOf = async (folder: string): Promise<number> => {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
};

/**
 * Baixa um arquivo grande: continua do pedaco que ja esta no disco, tenta de novo quando a rede cai e so entrega o arquivo depois de
 * conferir o tamanho e o sha256. Um arquivo com o nome final esta sempre inteiro e conferido.
 */
export async function downloadFile(request: DownloadRequest, options: DownloadOptions): Promise<void> {
  const { signal } = options;
  const part = partOf(request.path);
  await mkdir(dirname(request.path), { recursive: true, mode: 0o700 });
  if ((await sizeOf(part)) > request.bytes) await rm(part, { force: true });
  const missing = request.bytes - (await sizeOf(part));
  if ((await (options.freeBytes ?? freeBytesOf)(dirname(request.path))) < missing + RESERVE_BYTES) throw new DownloadError("no_space", "the file does not fit on the disk");

  let failures = 0;
  while ((await sizeOf(part)) < request.bytes) {
    const before = await sizeOf(part);
    try {
      await receive(request, part, before, options);
    } catch (error) {
      if (signal.aborted) throw new DownloadError("stopped", "stopped");
      if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new DownloadError("no_space", "the disk is full");
      if (error instanceof FinalError) throw error;
      failures = (await sizeOf(part)) > before ? 1 : failures + 1;
      if (failures >= MAX_ATTEMPTS) throw new DownloadError("failed", (error as Error).message);
      await sleep((options.retryMs ?? 1500) * 2 ** (failures - 1), signal);
    }
    if (signal.aborted) throw new DownloadError("stopped", "stopped");
  }

  if ((await sha256Of(part, signal)) !== request.sha256) {
    await rm(part, { force: true });
    throw new DownloadError("failed", "the file is not the expected one");
  }
  await rename(part, request.path);
}

async function sha256Of(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) hash.update(chunk as Buffer);
  } catch (error) {
    if (signal.aborted) throw new DownloadError("stopped", "stopped");
    throw new DownloadError("failed", (error as Error).message);
  }
  return hash.digest("hex");
}

/** Uma conexao: do byte `from` ate o fim ou ate ela cair. O que chegou fica no disco. */
async function receive(request: DownloadRequest, part: string, from: number, options: DownloadOptions): Promise<void> {
  const stalled = new AbortController();
  const signal = AbortSignal.any([options.signal, stalled.signal]);
  const stallMs = options.stallMs ?? 30_000;
  let timer = setTimeout(() => stalled.abort(new Error("the server stopped sending")), stallMs);
  try {
    const response = await follow(request.url, from, signal, options);
    if (!response.body) throw new Error("no body");
    // O servidor que ignora o `Range` manda desde o comeco: o pedaco antigo nao se aproveita.
    const start = response.status === 206 ? from : 0;
    if (response.status === 206 && !response.headers.get("content-range")?.startsWith(`bytes ${from}-`)) throw new FinalError("failed", "unexpected range");
    const file = await open(part, start > 0 ? "a" : "w", 0o600);
    let size = start;
    try {
      for await (const chunk of response.body) {
        clearTimeout(timer);
        timer = setTimeout(() => stalled.abort(new Error("the server stopped sending")), stallMs);
        size += chunk.byteLength;
        if (size > request.bytes) {
          await file.truncate(0);
          throw new FinalError("failed", "the file is bigger than expected");
        }
        await file.writeFile(chunk);
        options.progress?.(size);
      }
    } finally {
      await file.close();
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Segue os redirecionamentos (os dois servidores mandam para um deposito) so por HTTPS. */
async function follow(address: string, from: number, signal: AbortSignal, { fetchImpl = fetch, insecure = false }: DownloadOptions): Promise<Response> {
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== "https:" && !insecure) throw new FinalError("failed", "not an https address");
    const response = await fetchImpl(url, { redirect: "manual", signal, headers: { "user-agent": "candeia-modelos", "accept-encoding": "identity", ...(from > 0 ? { range: `bytes=${from}-` } : {}) } });
    if (response.status === 200 || response.status === 206) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    const again = response.status === 408 || response.status === 429 || response.status >= 500;
    throw again ? new Error(`HTTP ${response.status}`) : new FinalError("failed", `HTTP ${response.status}`);
  }
  throw new FinalError("failed", "too many redirects");
}
