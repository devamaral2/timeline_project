/**
 * A leitura da tela, garantida no box (ADR 0065): do que o cliente RFB (RFC 6143) manda, so passa o que pede a imagem. Teclado,
 * mouse e area de transferencia sao descartados, e o que nao se conhece fecha a conexao. O x11vnc tambem roda com `-viewonly`;
 * este filtro vale mesmo que alguem o troque por outro no mesmo soquete.
 *
 * Ao x11vnc so chegam mensagens inteiras, dos tipos que ele enquadra do mesmo jeito que aqui: nao ha como esconder um clique
 * dentro de outra mensagem.
 */

/** Os tipos de mensagem cliente → servidor. */
const SET_PIXEL_FORMAT = 0;
const SET_ENCODINGS = 2;
const FRAMEBUFFER_UPDATE_REQUEST = 3;
const KEY_EVENT = 4;
const POINTER_EVENT = 5;
const CLIENT_CUT_TEXT = 6;
const QEMU_EXTENSION = 255;

const MAX_ENCODINGS = 256;
const MAX_CUT_TEXT = 1024 * 1024;

export class RfbReadOnlyFilter {
  private pending = Buffer.alloc(0);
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
      case KEY_EVENT:
        return whole(8, false);
      case POINTER_EVENT:
        return whole(6, false);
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
        return whole(12, false);
      }
      default:
        throw new Error("mensagem RFB recusada");
    }
  }
}
