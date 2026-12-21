/**
 * Quem manda na tela, garantido no box (ADR 0065): do que o cliente RFB (RFC 6143) manda, so passa o que pede a imagem, a menos
 * que a conexao tenha o controle da tela, e ai tambem passam teclado e mouse. A area de transferencia e sempre descartada, e o que
 * nao se conhece fecha a conexao. O x11vnc aceita entrada de quem chega ao soquete dele: este filtro e a unica porta para a pessoa.
 *
 * Ao x11vnc so chegam mensagens inteiras, dos tipos que ele enquadra do mesmo jeito que aqui: nao ha como esconder um clique
 * dentro de outra mensagem.
 */

/** Os tipos de mensagem cliente → servidor. */
const SET_PIXEL_FORMAT = 0;
const SET_ENCODINGS = 2;
const FRAMEBUFFER_UPDATE_REQUEST = 3;
const KEY_INPUT = 4;
const POINTER_INPUT = 5;
const CLIENT_CUT_TEXT = 6;
const QEMU_EXTENSION = 255;

const MAX_ENCODINGS = 256;
const MAX_CUT_TEXT = 1024 * 1024;

export class RfbFilter {
  private pending = Buffer.alloc(0);
  /** O que o x11vnc recebeu apertado, para soltar quando o controle sair desta conexao. */
  private readonly keys = new Map<string, Buffer>();
  private buttons: Buffer | undefined;

  /** `canInput` e conferido mensagem a mensagem: o controle pode sair no meio de um pedaco. */
  constructor(private readonly canInput: () => boolean = () => false) {}
  private stage: "version" | "security" | "init" | "messages" = "version";
  /** Quanto ainda falta jogar fora de uma area de transferencia: ela nao e guardada. */
  private skip = 0;

  /** O que deste pedaco vai ao servidor. Lanca quando o cliente sai do protocolo: quem chama fecha a conexao. */
  push(chunk: Buffer): Buffer {
    let data = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    const forward: Buffer[] = [];
    for (;;) {
      if (this.skip > 0) {
        const dropped = Math.min(this.skip, data.length);
        data = data.subarray(dropped);
        this.skip -= dropped;
      }
      const step = data.length === 0 ? undefined : this.next(data);
      if (!step) break;
      if (step.out) forward.push(step.out);
      this.skip = step.skip ?? 0;
      data = data.subarray(step.consumed);
    }
    this.pending = Buffer.from(data);
    return Buffer.concat(forward);
  }

  /** As mensagens que soltam o que esta apertado; depois delas nada mais fica preso. */
  releaseInput(): Buffer {
    const released = [...this.keys.values()];
    this.keys.clear();
    if (this.buttons) released.push(this.buttons);
    this.buttons = undefined;
    return Buffer.concat(released);
  }

  /** A proxima mensagem, ou nada quando ela ainda nao chegou inteira. */
  private next(data: Buffer): { consumed: number; out?: Buffer; skip?: number } | undefined {
    if (this.stage === "version") {
      if (data.length < 12) return undefined;
      const version = data.subarray(0, 12);
      if (!/^RFB 003\.00[78]\n$/.test(version.toString("latin1"))) throw new Error("versao RFB recusada");
      this.stage = "security";
      return { consumed: 12, out: version };
    }
    if (this.stage === "security") {
      // 1 = sem autenticacao: quem autentica e o box, antes do RFB.
      if (data[0] !== 1) throw new Error("autenticacao RFB recusada");
      this.stage = "init";
      return { consumed: 1, out: data.subarray(0, 1) };
    }
    if (this.stage === "init") {
      this.stage = "messages";
      // Sempre compartilhada: um espectador novo nao derruba os outros.
      return { consumed: 1, out: Buffer.from([1]) };
    }
    const whole = (length: number, keep: boolean) => (data.length < length ? undefined : { consumed: length, ...(keep ? { out: data.subarray(0, length) } : {}) });
    switch (data[0]) {
      case SET_PIXEL_FORMAT:
        return whole(20, true);
      case SET_ENCODINGS: {
        if (data.length < 4) return undefined;
        const count = data.readUInt16BE(2);
        if (count > MAX_ENCODINGS) throw new Error("lista de codificacoes grande demais");
        return whole(4 + 4 * count, true);
      }
      case FRAMEBUFFER_UPDATE_REQUEST:
        return whole(10, true);
      case KEY_INPUT: {
        if (data.length < 8) return undefined;
        if (!this.canInput()) return { consumed: 8 };
        const message = data.subarray(0, 8);
        this.track(`key:${message.readUInt32BE(4)}`, message[1] !== 0, () => {
          const up = Buffer.from(message);
          up[1] = 0;
          return up;
        });
        return { consumed: 8, out: message };
      }
      case POINTER_INPUT: {
        if (data.length < 6) return undefined;
        if (!this.canInput()) return { consumed: 6 };
        const message = data.subarray(0, 6);
        const up = Buffer.from(message);
        up[1] = 0;
        this.buttons = message[1] === 0 ? undefined : up;
        return { consumed: 6, out: message };
      }
      case CLIENT_CUT_TEXT: {
        if (data.length < 8) return undefined;
        // Tamanho negativo: a area de transferencia estendida, com o tamanho em modulo.
        const length = Math.abs(data.readInt32BE(4));
        if (length > MAX_CUT_TEXT) throw new Error("area de transferencia grande demais");
        return { consumed: 8, skip: length };
      }
      case QEMU_EXTENSION: {
        if (data.length < 2) return undefined;
        // So a tecla estendida (subtipo 0).
        if (data[1] !== 0) throw new Error("mensagem RFB recusada");
        if (data.length < 12) return undefined;
        if (!this.canInput()) return { consumed: 12 };
        const message = data.subarray(0, 12);
        this.track(`qemu:${message.readUInt32BE(4)}:${message.readUInt32BE(8)}`, message.readUInt16BE(2) !== 0, () => {
          const up = Buffer.from(message);
          up.writeUInt16BE(0, 2);
          return up;
        });
        return { consumed: 12, out: message };
      }
      default:
        throw new Error("mensagem RFB recusada");
    }
  }

  private track(name: string, down: boolean, release: () => Buffer): void {
    if (down) this.keys.set(name, release());
    else this.keys.delete(name);
  }
}
