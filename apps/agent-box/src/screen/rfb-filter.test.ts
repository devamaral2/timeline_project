import { beforeEach, describe, expect, it } from "vitest";
import { RfbFilter } from "./rfb-filter";

/** As mensagens que um cliente RFB manda (RFC 6143). */
const version = Buffer.from("RFB 003.008\n");
const none = Buffer.from([1]);
const clientInit = Buffer.from([0]);
const setPixelFormat = Buffer.from([0, ...new Array(19).fill(7)]);
const setEncodings = Buffer.from([2, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 1]);
const updateRequest = Buffer.from([3, 1, 0, 0, 0, 0, 5, 160, 3, 132]);
const keyInput = Buffer.from([4, 1, 0, 0, 0, 0, 0, 0x61]);
const pointerInput = Buffer.from([5, 1, 0, 10, 0, 20]);
const cutText = Buffer.from([6, 0, 0, 0, 0, 0, 0, 3, 0x61, 0x62, 0x63]);
const extendedCutText = Buffer.from([6, 0, 0, 0, 0xff, 0xff, 0xff, 0xfc, 1, 2, 3, 4]);
const qemuKey = Buffer.from([255, 0, 0, 1, 0, 0, 0, 0x61, 0, 0, 0, 30]);

const handshake = Buffer.concat([version, none, clientInit]);
const forwarded = (filter: RfbFilter, ...chunks: Buffer[]) => Buffer.concat(chunks.map((chunk) => filter.push(chunk)));
/** O `ClientInit` sai sempre compartilhado: um espectador nunca derruba o outro. */
const shared = Buffer.concat([version, none, Buffer.from([1])]);

describe("a conexao de leitura da tela", () => {
  it("passa o aperto de mao e o que so pede a imagem", () => {
    const output = forwarded(new RfbFilter(), handshake, setPixelFormat, setEncodings, updateRequest);
    expect(output).toEqual(Buffer.concat([shared, setPixelFormat, setEncodings, updateRequest]));
  });

  it("descarta teclado, mouse e area de transferencia, inclusive no meio do que passa", () => {
    const stream = Buffer.concat([handshake, keyInput, updateRequest, pointerInput, cutText, extendedCutText, qemuKey, updateRequest]);
    expect(forwarded(new RfbFilter(), stream)).toEqual(Buffer.concat([shared, updateRequest, updateRequest]));
  });

  it("aguenta o fluxo byte a byte", () => {
    const stream = Buffer.concat([handshake, setEncodings, keyInput, cutText, pointerInput, updateRequest]);
    const filter = new RfbFilter();
    expect(forwarded(filter, ...[...stream].map((byte) => Buffer.from([byte])))).toEqual(Buffer.concat([shared, setEncodings, updateRequest]));
  });

  it.each([
    ["uma versao que nao e a 3.7 nem a 3.8", Buffer.from("RFB 003.003\n")],
    ["uma autenticacao que o servidor nao oferece", Buffer.concat([version, Buffer.from([2])])],
    ["um pedido de mudar o tamanho da tela", Buffer.concat([handshake, Buffer.from([251, 0, 5, 160, 3, 132, 0, 0])])],
    ["um pedido de desligar (xvp)", Buffer.concat([handshake, Buffer.from([250, 0, 1, 2])])],
    ["uma mensagem desconhecida", Buffer.concat([handshake, Buffer.from([9, 1, 0, 0])])],
    ["uma area de transferencia sem tamanho razoavel", Buffer.concat([handshake, Buffer.from([6, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff])])],
    ["uma lista de codificacoes sem tamanho razoavel", Buffer.concat([handshake, Buffer.from([2, 0, 0xff, 0xff])])],
  ])("fecha a conexao com %s", (_name, stream) => {
    expect(() => new RfbFilter().push(stream)).toThrow();
  });
});

const key = (down: boolean, keysym: number) => Buffer.from([4, down ? 1 : 0, 0, 0, 0, 0, keysym >> 8, keysym & 0xff]);
const pointer = (mask: number, x: number, y: number) => Buffer.from([5, mask, 0, x, 0, y]);
const qemu = (down: boolean, keysym: number, keycode: number) => Buffer.from([255, 0, 0, down ? 1 : 0, 0, 0, 0, keysym, 0, 0, 0, keycode]);

describe("a conexao que assumiu o controle", () => {
  let mine = true;
  const controlling = () => new RfbFilter(() => mine);

  beforeEach(() => {
    mine = true;
  });

  it("manda teclado e mouse; a area de transferencia continua descartada", () => {
    const stream = Buffer.concat([handshake, keyInput, pointerInput, cutText, qemuKey, updateRequest]);
    expect(forwarded(controlling(), stream)).toEqual(Buffer.concat([shared, keyInput, pointerInput, qemuKey, updateRequest]));
  });

  it("deixa de mandar assim que perde o controle, na mesma conexao", () => {
    const filter = controlling();
    forwarded(filter, handshake);
    mine = false;
    expect(forwarded(filter, Buffer.concat([keyInput, pointerInput, updateRequest]))).toEqual(updateRequest);
  });

  it("ao perder o controle, solta o que ficou apertado: as teclas e os botoes, onde o ponteiro esta", () => {
    const filter = controlling();
    forwarded(filter, handshake, key(true, 0xffe3), key(true, 0x61), key(false, 0x61), qemu(true, 0x62, 48), pointer(1, 40, 50));

    const released = filter.releaseInput();

    expect(released).toEqual(Buffer.concat([key(false, 0xffe3), qemu(false, 0x62, 48), pointer(0, 40, 50)]));
    expect(filter.releaseInput()).toHaveLength(0);
  });

  it("nada apertado, nada a soltar; o que foi descartado nao conta", () => {
    mine = false;
    const filter = controlling();
    forwarded(filter, handshake, key(true, 0x61), pointer(1, 1, 1));
    expect(filter.releaseInput()).toHaveLength(0);
  });
});
