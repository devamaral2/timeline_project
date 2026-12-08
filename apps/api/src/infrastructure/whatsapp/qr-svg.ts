import QRCode from "qrcode";

/** O texto do QR da Baileys como um SVG que a tela mostra num `<img>`. Sem margem de cor: o fundo e do tema da tela. */
export function renderQrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "L" });
}
