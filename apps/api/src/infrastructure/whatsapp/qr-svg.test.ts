import { expect, test } from "vitest";
import { renderQrSvg } from "./qr-svg";

test("o QR da Baileys vira um SVG sem script", async () => {
  const svg = await renderQrSvg("2@fakeref,fakekey,fakeadv,fakeid");

  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg).toContain("viewBox");
  expect(svg).not.toMatch(/<script|onload/i);
});
