import { describe, expect, it } from "vitest";
import { glyphFrame, pathBounds } from "./glyph-frame";

/**
 * Os enquadramentos do quadro "G1 · Ajuste fino": a escala em torno do centro do desenho, numa grade de 16, e o traço
 * em unidades do grupo escalado.
 */
const BOARD = [
  { size: 14, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.497, paths: ["M2.5 7.5L8 2.8l5.5 4.7", "M4.2 6.3v6.9h7.6V6.3", "M6.8 13.2V9.7h2.4v3.5"] },
  { size: 14, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.633, paths: ["M5.4 8a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z", "M8 2L8 3.4", "M8 12.6L8 14", "M2 8L3.4 8", "M12.6 8L14 8", "M3.8 3.8L4.8 4.8", "M11.2 11.2L12.2 12.2", "M12.2 3.8L11.2 4.8", "M4.8 11.2L3.8 12.2"] },
  { size: 14, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.633, paths: ["M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z"] },
  { size: 16, scale: 1.1673, cx: 8.0, cy: 8.0, stroke: 1.371, paths: ["M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4", "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8ZM10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7 -1.7V5.8ZM5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7ZM10.2 10.2h1.7a1.6 1.6 0 1 1 -1.7 1.7v-1.7Z"] },
  { size: 16, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.397, paths: ["M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z", "M7.2 2.5L7.2 13.5", "M7.2 8L13.5 8"] },
  { size: 16, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.524, paths: ["M8 2L14 8L8 14L2 8Z", "M8 5.6L10.4 8L8 10.4L5.6 8Z"] },
  { size: 16, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.524, paths: ["M8 2L13 4.9L13 11.1L8 14L3 11.1L3 4.9Z", "M8 4.4L11 6.1", "M11 9.9L8 11.6", "M5 6.1L5 9.9"] },
  { size: 16, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.397, paths: ["M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z", "M8 2.5L8 13.5", "M2.5 8L13.5 8"] },
  { size: 16, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.397, paths: ["M2.5 5h3.2l4.2 6h3.6", "M9.9 5h3.6"] },
  { size: 16, scale: 1.1117, cx: 8.0, cy: 7.867, stroke: 1.439, paths: ["M8 2.2L8 7.5", "M4.6 4.4a5.2 5.2 0 1 0 6.8 0"] },
  { size: 16, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.397, paths: ["M4 2.5L12 2.5", "M4 13.5L12 13.5", "M4.8 2.5v2.2L8 8l3.2 -3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2"] },
  { size: 16, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.397, paths: ["M2.5 7.5L8 2.8l5.5 4.7", "M4.2 6.3v6.9h7.6V6.3", "M6.8 13.2V9.7h2.4v3.5"] },
  { size: 16, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.524, paths: ["M5.4 8a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z", "M8 2L8 3.4", "M8 12.6L8 14", "M2 8L3.4 8", "M12.6 8L14 8", "M3.8 3.8L4.8 4.8", "M11.2 11.2L12.2 12.2", "M12.2 3.8L11.2 4.8", "M4.8 11.2L3.8 12.2"] },
  { size: 16, scale: 1.3696, cx: 8.0, cy: 8.0, stroke: 1.168, paths: ["M4.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0Z", "M3.4 3.4L5.6 5.6", "M12.6 3.4L10.4 5.6", "M3.4 12.6L5.6 10.4", "M12.6 12.6L10.4 10.4"] },
  { size: 16, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.397, paths: ["M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z", "M6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z"] },
  { size: 16, scale: 1.0862, cx: 8.0, cy: 8.0, stroke: 1.473, paths: ["M8 2.2L9.6 3.8L8 5.4L6.4 3.8Z", "M8 10.6L9.6 12.2L8 13.8L6.4 12.2Z", "M3.8 6.4L5.4 8L3.8 9.6L2.2 8Z", "M12.2 6.4L13.8 8L12.2 9.6L10.6 8Z"] },
  { size: 16, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.524, paths: ["M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z"] },
  { size: 16, scale: 1.115, cx: 8.2, cy: 8.15, stroke: 1.435, paths: ["M4 2.5L4 13.8", "M4 3h8.4l-2 3l2 3H4"] },
  { size: 24, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.164, paths: ["M2.5 7.5L8 2.8l5.5 4.7", "M4.2 6.3v6.9h7.6V6.3", "M6.8 13.2V9.7h2.4v3.5"] },
  { size: 24, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.27, paths: ["M5.4 8a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z", "M8 2L8 3.4", "M8 12.6L8 14", "M2 8L3.4 8", "M12.6 8L14 8", "M3.8 3.8L4.8 4.8", "M11.2 11.2L12.2 12.2", "M12.2 3.8L11.2 4.8", "M4.8 11.2L3.8 12.2"] },
  { size: 24, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.27, paths: ["M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z"] },
  { size: 14, scale: 1.1673, cx: 8.0, cy: 8.0, stroke: 1.469, paths: ["M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4", "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8ZM10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7 -1.7V5.8ZM5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7ZM10.2 10.2h1.7a1.6 1.6 0 1 1 -1.7 1.7v-1.7Z"] },
  { size: 14, scale: 1.05, cx: 8.0, cy: 8.0, stroke: 1.633, paths: ["M8 2L13 4.9L13 11.1L8 14L3 11.1L3 4.9Z", "M8 4.4L11 6.1", "M11 9.9L8 11.6", "M5 6.1L5 9.9"] },
  { size: 14, scale: 1.3696, cx: 8.0, cy: 8.0, stroke: 1.252, paths: ["M4.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0Z", "M3.4 3.4L5.6 5.6", "M12.6 3.4L10.4 5.6", "M3.4 12.6L5.6 10.4", "M12.6 12.6L10.4 10.4"] },
  { size: 14, scale: 1.1455, cx: 8.0, cy: 8.0, stroke: 1.497, paths: ["M4 2.5L12 2.5", "M4 13.5L12 13.5", "M4.8 2.5v2.2L8 8l3.2 -3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2"] },
];

describe("glyphFrame", () => {
  it.each(BOARD)("enquadra como o quadro G1 ($size px, escala $scale, $paths)", ({ paths, size, scale, cx, cy, stroke }) => {
    const frame = glyphFrame(paths, size, 16);
    expect(16 / frame.side).toBeCloseTo(scale, 3);
    expect(frame.minX + frame.side / 2).toBeCloseTo(cx, 2);
    expect(frame.minY + frame.side / 2).toBeCloseTo(cy, 2);
    expect(frame.strokeWidth).toBeCloseTo(stroke, 2);
  });

  it("mede os extremos de curvas e arcos, não os pontos de controle", () => {
    expect(pathBounds(["M0 0C0 4 4 4 4 0"])).toEqual({ minX: 0, minY: 0, maxX: 4, maxY: 3 });
    expect(pathBounds(["M2 8a6 6 0 0 1 12 0"])).toEqual({ minX: 2, minY: 2, maxX: 14, maxY: 8 });
    expect(pathBounds(["M3 3a1 1 0 011 1"])).toEqual({ minX: 3, minY: 3, maxX: 4, maxY: 4 });
  });

  it("sem traços, devolve a grade inteira", () => {
    expect(glyphFrame([], 16, 16)).toEqual({ minX: 0, minY: 0, side: 16, strokeWidth: 1.6 });
  });
});
