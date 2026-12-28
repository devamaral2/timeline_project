import { randomBytes } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type DownloadOptions, downloadFile } from "./download";
import { fileServer, listen, sha256, temporaryFolder } from "./testing/fakes";

const data = randomBytes(300_000);
let folder: Awaited<ReturnType<typeof temporaryFolder>>;
const closing: (() => Promise<void>)[] = [];
beforeEach(async () => {
  folder = await temporaryFolder();
});
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  await folder.remove();
});

const file = () => join(folder.path, "model.gguf");
const serving = async () => {
  const server = await fileServer(data);
  closing.push(server.close);
  return server;
};
const fetchTo = (url: string, options: Partial<DownloadOptions> = {}, hash = sha256(data)) =>
  downloadFile({ url, path: file(), bytes: data.length, sha256: hash }, { signal: new AbortController().signal, insecure: true, retryMs: 1, ...options });

it("continua do pedaço que já estava no disco e só dá o nome final ao arquivo conferido", async () => {
  const server = await serving();
  await writeFile(`${file()}.part`, data.subarray(0, 100_000));
  await fetchTo(server.url);
  expect(server.ranges).toEqual(["bytes=100000-"]);
  expect((await readFile(file())).equals(data)).toBe(true);
  await expect(stat(`${file()}.part`)).rejects.toThrow();
});

it("a conexão que cai no meio é retomada", async () => {
  let calls = 0;
  const server = await listen((request, response) => {
    calls += 1;
    const from = Number(/(\d+)/.exec(request.headers.range ?? "0")?.[1]);
    response.writeHead(from > 0 ? 206 : 200, { "content-length": data.length - from, "content-range": `bytes ${from}-${data.length - 1}/${data.length}` });
    if (calls === 1) response.write(data.subarray(0, 120_000), () => setTimeout(() => response.destroy(), 20));
    else response.end(data.subarray(from));
  });
  closing.push(server.close);
  await fetchTo(server.url);
  expect(calls).toBe(2);
  expect((await readFile(file())).equals(data)).toBe(true);
  expect((await stat(file())).mode & 0o077).toBe(0);
});

it("um arquivo que não é o esperado é apagado, não entregue", async () => {
  const server = await serving();
  await expect(fetchTo(server.url, {}, sha256("outro"))).rejects.toMatchObject({ reason: "failed" });
  await expect(stat(file())).rejects.toThrow();
  await expect(stat(`${file()}.part`)).rejects.toThrow();
});

it("sem espaço no disco nem começa", async () => {
  const server = await serving();
  await expect(fetchTo(server.url, { freeBytes: async () => 1000 })).rejects.toMatchObject({ reason: "no_space" });
  expect(server.ranges).toEqual([]);
});

it("um redirecionamento para um endereço sem HTTPS é recusado", async () => {
  const seen: string[] = [];
  const fetchImpl = (async (url: URL) => {
    seen.push(url.href);
    return new Response(null, { status: 302, headers: { location: "http://outro.example/arquivo" } });
  }) as unknown as typeof fetch;
  await expect(fetchTo("https://registry.example/arquivo", { insecure: false, fetchImpl })).rejects.toMatchObject({ reason: "failed" });
  expect(seen).toEqual(["https://registry.example/arquivo"]);
});

it("parar guarda o pedaço para depois", async () => {
  const server = await fileServer(data, { firstBytes: 100_000 });
  closing.push(server.close);
  const abort = new AbortController();
  await expect(fetchTo(server.url, { signal: abort.signal, progress: () => abort.abort() })).rejects.toMatchObject({ reason: "stopped" });
  expect((await stat(`${file()}.part`)).size).toBeGreaterThan(0);
});
