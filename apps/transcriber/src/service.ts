import type { TranscriptionDeliveryInput, TranscriptionReservation } from "@repo/contracts";
import { errorMessage } from "./error-message";
import { LeaseKeeper } from "./lease-keeper";
import type { Logger } from "./logger";
import {
  DeliveryTooLargeError,
  type Diarizer,
  LeaseLostError,
  WorkerAuthError,
  type AudioStore,
  type Target,
  type Whisper,
  type WorkerApi,
  type WorkerTargets,
  type YtDlp,
} from "./ports";
import { type Limits, processRequest } from "./process-request";

export interface ServiceConfig {
  limits: Limits;
  /** O intervalo entre buscas quando a fila está vazia. */
  pollMs: number;
  /** O teto do recuo quando a busca falha. */
  maxBackoffMs: number;
  /** De quanto em quanto tempo renovar o lease enquanto trabalha (o lease dura 5 min). */
  leaseRenewMs: number;
  /** De quanto em quanto tempo limpar o cache. */
  cleanupIntervalMs: number;
  /** A espera antes de cada nova tentativa de entrega; o tamanho da lista é o número de repetições. */
  deliveryRetryDelaysMs: number[];
}

export interface ServiceDeps {
  targets: WorkerTargets;
  ytdlp: YtDlp;
  whisper: Whisper;
  diarizer: Diarizer;
  cache: AudioStore & { cleanup(now: Date): Promise<string[]> };
  log: Logger;
  config: ServiceConfig;
  now(): Date;
  /** Dorme `ms`; acorda antes se `signal` abortar. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/**
 * O laço do serviço local: um pedido por vez, do pedido reservado à entrega, entre todos os destinos (ADR 0029). Quem
 * reservou o pedido é quem recebe a renovação do lease e a entrega. Se o computador desliga, o serviço morre, ou o
 * lease se perde, nada é entregue: o lease vence e a API devolve o pedido à fila.
 */
export class TranscriberService {
  private lastCleanup: Date | null = null;
  /** O destino do último pedido: a próxima volta começa no seguinte, para nenhum esperar os outros esvaziarem. */
  private lastServed: string | null = null;
  /** A falha em curso de cada destino, para o log só falar quando ela muda. */
  private readonly failing = new Map<string, string>();
  private announced: string | null = null;

  constructor(private readonly deps: ServiceDeps) {}

  /** Ao subir: atualiza o `yt-dlp` e limpa o cache. Nenhum dos dois impede o serviço de trabalhar. */
  async startup(signal: AbortSignal): Promise<void> {
    const { log, ytdlp } = this.deps;
    log.info("subindo o serviço de transcrição");
    try {
      await ytdlp.update(signal);
      log.info("yt-dlp atualizado");
    } catch (cause) {
      log.warn(`não consegui atualizar o yt-dlp, sigo com o que está instalado: ${errorMessage(cause)}`);
    }
    await this.cleanCache();
  }

  async run(signal: AbortSignal): Promise<void> {
    await this.startup(signal);
    let failures = 0;
    while (!signal.aborted) {
      const result = await this.runOnce(signal);
      if (result === "handled") {
        failures = 0;
      } else if (result === "idle") {
        failures = 0;
        await this.deps.sleep(this.deps.config.pollMs, signal);
      } else {
        const wait = Math.min(this.deps.config.pollMs * 2 ** failures, this.deps.config.maxBackoffMs);
        failures += 1;
        await this.deps.sleep(wait, signal);
      }
    }
    this.deps.log.info("serviço parado");
  }

  /**
   * Uma volta: limpa o cache se já é hora, pergunta aos destinos, um a um, e trata o primeiro pedido que achar.
   * `"error"` é o que faz o serviço recuar: nenhum destino respondeu e há um de fora desta máquina entre eles.
   */
  async runOnce(signal: AbortSignal): Promise<"idle" | "handled" | "error"> {
    const { targets, config, now } = this.deps;
    if (!this.lastCleanup || now().getTime() - this.lastCleanup.getTime() >= config.cleanupIntervalMs) await this.cleanCache();

    const current = await targets.list();
    this.announce(current);

    const start = current.findIndex((target) => target.name === this.lastServed) + 1;
    let failed = 0;
    for (const target of [...current.slice(start), ...current.slice(0, start)]) {
      if (signal.aborted) break;
      let reservation: TranscriptionReservation | null;
      try {
        reservation = await target.api.next();
      } catch (cause) {
        failed += 1;
        this.reportFailure(target, cause);
        continue;
      }
      if (this.failing.delete(target.name)) this.deps.log.child(`[${target.name}]`).info("voltou a responder");
      if (!reservation) continue;

      this.lastServed = target.name;
      await this.handle(target, reservation, signal);
      return "handled";
    }
    const nothingAnswered = failed > 0 && failed === current.length;
    return nothingAnswered && current.some((target) => !target.local) ? "error" : "idle";
  }

  /** Diz no log quais são os destinos, quando a lista muda. */
  private announce(current: Target[]): void {
    const names = current.map((target) => target.name).join(", ") || "nenhum por enquanto";
    if (names === this.announced) return;
    this.announced = names;
    this.deps.log.info(`destinos: ${names}`);
    for (const name of this.failing.keys()) {
      if (!current.some((target) => target.name === name)) this.failing.delete(name);
    }
  }

  private reportFailure(target: Target, cause: unknown): void {
    const log = this.deps.log.child(`[${target.name}]`);
    const hint = target.local ? "rode pnpm worktree:transcriber-key nela" : "confira a chave no 1Password (ela pode ter sido revogada)";
    const message = cause instanceof WorkerAuthError ? `${cause.message}; ${hint}` : `não consegui buscar pedidos: ${errorMessage(cause)}`;
    if (this.failing.get(target.name) === message) return;
    this.failing.set(target.name, message);
    if (cause instanceof WorkerAuthError) log.error(message);
    // Worktree parada é o normal de uma máquina de desenvolvimento.
    else if (target.local) log.info(message);
    else log.warn(message);
  }

  private async cleanCache(): Promise<void> {
    const { cache, log, now } = this.deps;
    this.lastCleanup = now();
    try {
      const removed = await cache.cleanup(this.lastCleanup);
      log.info(removed.length > 0 ? `cache limpo: ${removed.length} arquivo(s) com mais de 7 dias apagado(s)` : "cache sem nada vencido");
    } catch (cause) {
      log.warn(`não consegui limpar o cache: ${errorMessage(cause)}`);
    }
  }

  private async handle({ name, api }: Target, reservation: TranscriptionReservation, shutdown: AbortSignal): Promise<void> {
    const { ytdlp, whisper, diarizer, cache, config, now } = this.deps;
    const log = this.deps.log.child(`[${name}]`).child(`[pedido ${reservation.requestId}]`);
    log.info(`pedido reservado: ${reservation.url}`);

    const work = new AbortController();
    const stopOnShutdown = () => work.abort();
    shutdown.addEventListener("abort", stopOnShutdown, { once: true });
    const keeper = new LeaseKeeper(api, reservation, config.leaseRenewMs, log, () => work.abort());
    keeper.start();

    try {
      const outcome = await processRequest(
        reservation.url,
        { ytdlp, whisper, diarizer, audio: cache, log, limits: config.limits, report: (stage, percent) => keeper.report(stage, percent), now },
        work.signal,
      );
      keeper.stop();

      if (outcome.kind === "abandoned") {
        log.warn(
          keeper.isLost
            ? "o pedido já tinha voltado à fila; nada a entregar"
            : "trabalho interrompido; o pedido volta à fila quando o lease vencer",
        );
        return;
      }
      if (outcome.kind === "failed") {
        log.error(`falhou (${outcome.code}): ${outcome.detail}`);
        await this.deliver(api, { requestId: reservation.requestId, leaseToken: reservation.leaseToken, outcome: "failed", code: outcome.code }, log);
        return;
      }
      log.info(`transcrição pronta: ${outcome.result.segments.length} fala(s), ${outcome.result.comments.length} comentário(s)`);
      await this.deliver(
        api,
        { requestId: reservation.requestId, leaseToken: reservation.leaseToken, outcome: "completed", result: outcome.result },
        log,
      );
    } finally {
      keeper.stop();
      shutdown.removeEventListener("abort", stopOnShutdown);
    }
  }

  /** Entrega com repetição para falha de rede. Sem conseguir, o pedido volta à fila quando o lease vencer. */
  private async deliver(api: WorkerApi, input: TranscriptionDeliveryInput, log: Logger): Promise<void> {
    const { config, sleep } = this.deps;
    const noAbort = new AbortController().signal;
    let current = input;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await api.deliver(current);
        log.info(
          result.status === "running"
            ? "entregue; a API está formatando o documento"
            : `entregue; a API encerrou o pedido com ${result.code}`,
        );
        return;
      } catch (cause) {
        if (cause instanceof LeaseLostError) {
          log.warn("não deu para entregar: o lease já tinha sido perdido e o pedido voltou à fila");
          return;
        }
        if (cause instanceof WorkerAuthError) {
          log.error(`${cause.message}; nada entregue, o pedido volta à fila quando o lease vencer`);
          return;
        }
        if (cause instanceof DeliveryTooLargeError && current.outcome === "completed") {
          log.error("a entrega passou do tamanho que o gateway aceita; encerrando o pedido como too_large");
          current = { requestId: input.requestId, leaseToken: input.leaseToken, outcome: "failed", code: "too_large" };
          continue;
        }
        const delay = config.deliveryRetryDelaysMs[attempt];
        if (delay === undefined) {
          log.error(`não consegui entregar (${errorMessage(cause)}); o pedido volta à fila quando o lease vencer`);
          return;
        }
        log.warn(`falha ao entregar (${errorMessage(cause)}); tentando de novo`);
        await sleep(delay, noAbort);
      }
    }
  }
}

