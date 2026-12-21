import { describe, expect, it } from "vitest";
import { RfbReadOnlyFilter } from "./rfb-read-only";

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
const forwarded = (filter: RfbReadOnlyFilter, ...chunks: Buffer[]) => Buffer.concat(chunks.map((chunk) => filter.push(chunk)));
/** O `ClientInit` sai sempre compartilhado: um espectador nunca derruba o outro. */
const shared = Buffer.concat([version, none, Buffer.from([1])]);

describe("a conexao de leitura da tela", () => {
  it("passa o aperto de mao e o que so pede a imagem", () => {
    const output = forwarded(new RfbReadOnlyFilter(), handshake, setPixelFormat, setEncodings, updateRequest);
    expect(output).toEqual(Buffer.concat([shared, setPixelFormat, setEncodings, updateRequest]));
  });

  it("descarta teclado, mouse e area de transferencia, inclusive no meio do que passa", () => {
    const stream = Buffer.concat([handshake, keyInput, updateRequest, pointerInput, cutText, extendedCutText, qemuKey, updateRequest]);
    expect(forwarded(new RfbReadOnlyFilter(), stream)).toEqual(Buffer.concat([shared, updateRequest, updateRequest]));
  });

  it("aguenta o fluxo byte a byte", () => {
    const stream = Buffer.concat([handshake, setEncodings, keyInput, cutText, pointerInput, updateRequest]);
    const filter = new RfbReadOnlyFilter();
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
    expect(() => new RfbReadOnlyFilter().push(stream)).toThrow();
  });
});
