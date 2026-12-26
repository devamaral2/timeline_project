import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config";

const base = { TRANSCRIBER_API_URL: "https://auth.exemplo.com/", TRANSCRIBER_DEVICE_KEY: "bdk_segredo", HOME: "/home/rafa" };
const main = { productionUrl: "https://gateway.exemplo.com", linkedWorktree: false };
const worktree = { ...main, linkedWorktree: true };

describe("configuração do serviço", () => {
  it("usa os padrões da spec: 4 h, 500 MB, 7 dias", () => {
    const config = loadConfig(base, main);

    expect(config.production).toEqual({ apiUrl: "https://auth.exemplo.com", deviceKey: "bdk_segredo" });
    expect(config.warnings).toEqual([]);
    expect(config.service.limits).toEqual({ maxDurationSeconds: 4 * 3600, maxAudioBytes: 500 * 1024 * 1024 });
    expect(config.cacheTtlMs).toBe(7 * 24 * 3600 * 1000);
    expect(config.cacheDir).toBe("/home/rafa/.cache/braid-transcriber");
  });

  it("deixa a duração, o tamanho e o prazo do cache configuráveis", () => {
    const config = loadConfig({
      ...base,
      TRANSCRIBER_MAX_DURATION_HOURS: "2.5",
      TRANSCRIBER_MAX_AUDIO_MB: "100",
      TRANSCRIBER_CACHE_DAYS: "3",
      TRANSCRIBER_CACHE_DIR: "/dados/cache",
      TRANSCRIBER_POLL_SECONDS: "10",
    }, main);

    expect(config.service.limits).toEqual({ maxDurationSeconds: 9000, maxAudioBytes: 100 * 1024 * 1024 });
    expect(config.cacheTtlMs).toBe(3 * 24 * 3600 * 1000);
    expect(config.cacheDir).toBe("/dados/cache");
    expect(config.service.pollMs).toBe(10_000);
  });

  it("respeita XDG_CACHE_HOME", () => {
    expect(loadConfig({ ...base, XDG_CACHE_HOME: "/xdg" }, main).cacheDir).toBe("/xdg/braid-transcriber");
  });

  it("a chave liga a produção no endereço versionado", () => {
    const config = loadConfig({ TRANSCRIBER_DEVICE_KEY: "bdk_segredo", HOME: "/home/rafa" }, main);

    expect(config.production).toEqual({ apiUrl: "https://gateway.exemplo.com", deviceKey: "bdk_segredo" });
    expect(config.warnings).toEqual([]);
  });

  it.each([{}, { TRANSCRIBER_API_URL: "https://auth.exemplo.com" }])(
    "sem a chave não há produção, e o aviso diz o nome e o Environment (%o)",
    (env) => {
      const config = loadConfig({ ...env, HOME: "/home/rafa" }, main);

      expect(config.production).toBeNull();
      expect(config.warnings).toHaveLength(1);
      expect(config.warnings[0]).toContain("TRANSCRIBER_DEVICE_KEY");
      expect(config.warnings[0]).toContain("transcriber_prod");
    },
  );

  it.each([{}, { TRANSCRIBER_API_URL: "https://auth.exemplo.com" }])(
    "uma worktree não envia nada à produção, mesmo com a chave (%o)",
    (env) => {
      const config = loadConfig({ ...env, TRANSCRIBER_DEVICE_KEY: "bdk_segredo", HOME: "/home/rafa" }, worktree);

      expect(config.production).toBeNull();
      expect(config.warnings).toHaveLength(1);
      expect(config.warnings[0]).toContain("worktree");
      expect(config.warnings[0]).not.toContain("bdk_segredo");
    },
  );

  it.each(["http://127.0.0.1:3102", "http://localhost:3102", "http://[::1]:3102"])("uma worktree ainda aponta para o endereço local %s", (url) => {
    const config = loadConfig({ TRANSCRIBER_API_URL: url, TRANSCRIBER_DEVICE_KEY: "bdk_local", HOME: "/home/rafa" }, worktree);

    expect(config.production).toEqual({ apiUrl: url, deviceKey: "bdk_local" });
  });

  it.each([["TRANSCRIBER_MAX_DURATION_HOURS", "0"], ["TRANSCRIBER_MAX_AUDIO_MB", "abc"], ["TRANSCRIBER_CACHE_DAYS", "-1"]])(
    "recusa %s=%s",
    (name, value) => {
      expect(() => loadConfig({ ...base, [name]: value }, main)).toThrow(ConfigError);
    },
  );

  it("recusa uma URL que não é http(s) e uma chave que não é de dispositivo", () => {
    expect(() => loadConfig({ ...base, TRANSCRIBER_API_URL: "ftp://x" }, main)).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, TRANSCRIBER_DEVICE_KEY: "token-de-sessao" }, main)).toThrow(ConfigError);
  });

  it("não deixa a chave aparecer na mensagem de erro", () => {
    try {
      loadConfig({ ...base, TRANSCRIBER_API_URL: "ftp://x", TRANSCRIBER_DEVICE_KEY: "bdk_segredo" }, main);
    } catch (cause) {
      expect((cause as Error).message).not.toContain("bdk_segredo");
    }
  });

  it("separa o comando de atualização do yt-dlp em palavras", () => {
    expect(loadConfig(base, main).ytdlpUpdate).toEqual(["yt-dlp", "-U"]);
    expect(loadConfig({ ...base, TRANSCRIBER_YTDLP_UPDATE: "pipx upgrade yt-dlp" }, main).ytdlpUpdate).toEqual(["pipx", "upgrade", "yt-dlp"]);
  });
});
