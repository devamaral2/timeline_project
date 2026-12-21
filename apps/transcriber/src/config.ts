import { homedir } from "node:os";
import { join } from "node:path";
import { DEVICE_KEY_PREFIX } from "@repo/contracts/device-key";
import type { Checkout } from "./checkout";
import type { ServiceConfig } from "./service";

export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(`configuração inválida:\n- ${problems.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

export interface Config {
  /** O destino de produção, ligado pela presença da chave. A chave nunca vai para o log. */
  production: { apiUrl: string; deviceKey: string } | null;
  /** O que o serviço deve dizer ao subir, sem impedir que ele suba. */
  warnings: string[];
  service: ServiceConfig;
  cacheDir: string;
  cacheTtlMs: number;
  ytdlpBin: string;
  /** O comando que atualiza o yt-dlp ao subir, já em palavras. */
  ytdlpUpdate: string[];
  /** Argumentos a mais para todo yt-dlp (por exemplo `--cookies-from-browser firefox`). */
  ytdlpExtraArgs: string[];
  ffmpegBin: string;
  whisperBin: string;
  whisperModel: string;
  whisperExtraArgs: string[];
  /** O Python do ambiente onde o pyannote está instalado. */
  diarizePython: string;
  diarizeModel: string;
}

type Env = Record<string, string | undefined>;

const DAY_MS = 24 * 3600 * 1000;
/** `localhost` (e `*.localhost`), 127.0.0.0/8 e `::1`: esta máquina. */
function isLoopback(url: string): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : "";
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

const words = (value: string | undefined, fallback: string[]) => (value?.trim() ? value.trim().split(/\s+/) : fallback);

/** Lê a configuração do ambiente (que o carregador do 1Password e o systemd preenchem) e do checkout de onde roda. */
export function loadConfig(env: Env, checkout: Checkout): Config {
  const problems: string[] = [];

  const positive = (name: string, fallback: number): number => {
    const raw = env[name];
    if (raw === undefined || raw === "") return fallback;
    const value = Number(raw);
    if (!(value > 0) || !Number.isFinite(value)) {
      problems.push(`${name} deve ser um número maior que zero`);
      return fallback;
    }
    return value;
  };

  const apiUrl = (env.TRANSCRIBER_API_URL ?? "").trim().replace(/\/+$/, "");
  if (apiUrl && !/^https?:\/\//.test(apiUrl)) problems.push("TRANSCRIBER_API_URL deve começar com http:// ou https://");

  const deviceKey = (env.TRANSCRIBER_DEVICE_KEY ?? "").trim();
  if (deviceKey && !deviceKey.startsWith(DEVICE_KEY_PREFIX)) {
    problems.push(`TRANSCRIBER_DEVICE_KEY não parece uma chave de dispositivo (deveria começar com ${DEVICE_KEY_PREFIX})`);
  }

  const maxDurationSeconds = Math.round(positive("TRANSCRIBER_MAX_DURATION_HOURS", 4) * 3600);
  const maxAudioBytes = Math.round(positive("TRANSCRIBER_MAX_AUDIO_MB", 500) * 1024 * 1024);
  const cacheTtlMs = Math.round(positive("TRANSCRIBER_CACHE_DAYS", 7) * DAY_MS);
  const pollMs = Math.round(positive("TRANSCRIBER_POLL_SECONDS", 30) * 1000);

  if (problems.length > 0) throw new ConfigError(problems);

  // A chave liga a produção; o endereço é o versionado, e o do ambiente só serve para apontar um teste a um gateway local.
  // Sem a chave o serviço sobe e atende só as worktrees.
  const warnings: string[] = [];
  let production: Config["production"] = null;
  const destination = apiUrl || checkout.productionUrl;
  if (!deviceKey) {
    warnings.push("não vou atender a produção: falta TRANSCRIBER_DEVICE_KEY no Environment transcriber_prod; atendo só as worktrees");
  } else if (checkout.linkedWorktree && !isLoopback(destination)) {
    warnings.push("não vou atender a produção: uma worktree não envia nada à produção (só um TRANSCRIBER_API_URL local vale aqui)");
  } else {
    production = { apiUrl: destination, deviceKey };
  }

  const home = env.HOME ?? homedir();
  const cacheDir = env.TRANSCRIBER_CACHE_DIR || join(env.XDG_CACHE_HOME || join(home, ".cache"), "braid-transcriber");
  const dataDir = join(env.XDG_DATA_HOME || join(home, ".local", "share"), "braid-transcriber");

  return {
    production,
    warnings,
    service: {
      limits: { maxDurationSeconds, maxAudioBytes },
      pollMs,
      maxBackoffMs: 5 * 60 * 1000,
      leaseRenewMs: 60 * 1000,
      cleanupIntervalMs: DAY_MS,
      deliveryRetryDelaysMs: [5_000, 20_000, 60_000],
    },
    cacheDir,
    cacheTtlMs,
    ytdlpBin: env.TRANSCRIBER_YTDLP_BIN || "yt-dlp",
    ytdlpUpdate: words(env.TRANSCRIBER_YTDLP_UPDATE, ["yt-dlp", "-U"]),
    ytdlpExtraArgs: words(env.TRANSCRIBER_YTDLP_ARGS, []),
    ffmpegBin: env.TRANSCRIBER_FFMPEG_BIN || "ffmpeg",
    whisperBin: env.TRANSCRIBER_WHISPER_BIN || "whisper-cli",
    whisperModel: env.TRANSCRIBER_WHISPER_MODEL || join(dataDir, "models", "ggml-large-v3-turbo-q5_0.bin"),
    whisperExtraArgs: words(env.TRANSCRIBER_WHISPER_ARGS, []),
    diarizePython: env.TRANSCRIBER_DIARIZE_PYTHON || join(dataDir, "venv", "bin", "python"),
    diarizeModel: env.TRANSCRIBER_DIARIZE_MODEL || "pyannote/speaker-diarization-3.1",
  };
}
