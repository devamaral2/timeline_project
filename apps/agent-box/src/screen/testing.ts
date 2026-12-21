import { rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";

/**
 * Um servidor RFB de mentira num soquete unix, no lugar do x11vnc: pinta a tela inteira de uma cor so e guarda tudo o que o cliente
 * mandou. Serve aos testes do box e ao e2e (o host de teste nao tem Xvfb); o x11vnc de verdade e provado por `scripts/smoke-image.mjs`.
 */

export type Color = readonly [red: number, green: number, blue: number];

export interface FakeVnc {
  /** Muda a cor e manda a tela nova a quem esta esperando. */
  paint(color: Color): void;
  /** Os bytes que o servidor recebeu, de todas as conexoes. */
  received(): Buffer;
  /** Quantas conexoes estao abertas. */
  connections(): number;
  close(): Promise<void>;
}

export const FAKE_WIDTH = 320;
export const FAKE_HEIGHT = 200;

/** O formato de pixel que o servidor anuncia: 32 bits, `0x00RRGGBB` little-endian. */
const PIXEL_FORMAT = [32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0];

export async function startFakeVnc(path: string, initial: Color = [200, 30, 30]): Promise<FakeVnc> {
  await rm(path, { force: true });
  let color = initial;
  const received: Buffer[] = [];
  const clients = new Set<{ socket: Socket; refresh(): void }>();

  const server = createServer((socket) => {
    let pending = Buffer.alloc(0);
    let stage: "version" | "security" | "init" | "messages" = "version";
    let shifts = [16, 8, 0];
    let waiting = false;

    const sendFrame = () => {
      waiting = false;
      const header = Buffer.alloc(16);
      header.writeUInt16BE(1, 2);
      header.writeUInt16BE(FAKE_WIDTH, 8);
      header.writeUInt16BE(FAKE_HEIGHT, 10);
      const pixel = Buffer.alloc(4);
      pixel.writeUInt32LE((((color[0] << (shifts[0] as number)) | (color[1] << (shifts[1] as number)) | (color[2] << (shifts[2] as number))) >>> 0) as number);
      socket.write(Buffer.concat([header, Buffer.alloc(FAKE_WIDTH * FAKE_HEIGHT * 4, pixel)]));
    };
    const client = { socket, refresh: () => void (waiting && sendFrame()) };
    clients.add(client);
    socket.on("close", () => clients.delete(client));
    socket.on("error", () => socket.destroy());
    socket.write("RFB 003.008\n");

    const take = (length: number): Buffer | undefined => {
      if (pending.length < length) return undefined;
      const out = pending.subarray(0, length);
      pending = pending.subarray(length);
      return out;
    };
    socket.on("data", (chunk) => {
      received.push(chunk);
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (stage === "version") {
          if (!take(12)) return;
          socket.write(Buffer.from([1, 1]));
          stage = "security";
        } else if (stage === "security") {
          if (!take(1)) return;
          socket.write(Buffer.from([0, 0, 0, 0]));
          stage = "init";
        } else if (stage === "init") {
          if (!take(1)) return;
          const name = Buffer.from("tela de mentira");
          const init = Buffer.alloc(24);
          init.writeUInt16BE(FAKE_WIDTH, 0);
          init.writeUInt16BE(FAKE_HEIGHT, 2);
          Buffer.from(PIXEL_FORMAT).copy(init, 4);
          init.writeUInt32BE(name.length, 20);
          socket.write(Buffer.concat([init, name]));
          stage = "messages";
        } else {
          const type = pending[0];
          if (type === undefined) return;
          if (type === 0) {
            const message = take(20);
            if (!message) return;
            shifts = [message[14] as number, message[15] as number, message[16] as number];
          } else if (type === 2) {
            if (pending.length < 4 || !take(4 + 4 * pending.readUInt16BE(2))) return;
          } else if (type === 3) {
            const message = take(10);
            if (!message) return;
            waiting = true;
            // Pedido nao incremental: a tela inteira agora. O incremental espera algo mudar.
            if (message[1] === 0) sendFrame();
          } else {
            pending = Buffer.alloc(0);
          }
        }
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });

  return {
    paint(next) {
      color = next;
      for (const client of clients) client.refresh();
    },
    received: () => Buffer.concat(received),
    connections: () => clients.size,
    close: async () => {
      for (const client of clients) client.socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
