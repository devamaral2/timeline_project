/**
 * O enquadramento do glifo de projeto ("G1 · Ajuste fino"): o catálogo desenha cada glifo com uma sobra diferente na
 * grade, então cada um é centrado pela própria caixa e ampliado até o lado maior ocupar 12,6 de 16. O traço é fixo na
 * tela (1,5 px a 14, 1,6 a 16, 2 a 24), em vez de afinar junto com o desenho. O Android copia a conta, linha a linha,
 * em `domain/project/GlyphFrame.kt`, e confere contra as fixtures geradas daqui.
 */

/** Quanto da caixa o lado maior do desenho ocupa. */
const GLYPH_SHARE = 12.6 / 16;

export interface GlyphFrame {
  /** O canto e o lado da caixa quadrada, em unidades da grade: o `viewBox` do `<svg>`. */
  minX: number;
  minY: number;
  side: number;
  /** O traço em unidades da grade que dá a espessura certa na tela. */
  strokeWidth: number;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** A espessura do traço na tela, em px, de um glifo desenhado com `size` px de lado. */
export function glyphStrokePx(size: number): number {
  return 0.8 + 0.05 * size;
}

export function glyphFrame(paths: readonly string[], size: number, grid: number): GlyphFrame {
  const bounds = pathBounds(paths);
  const larger = bounds ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) : 0;
  const side = larger > 0 ? larger / GLYPH_SHARE : grid;
  const centerX = bounds && larger > 0 ? (bounds.minX + bounds.maxX) / 2 : grid / 2;
  const centerY = bounds && larger > 0 ? (bounds.minY + bounds.maxY) / 2 : grid / 2;
  return { minX: centerX - side / 2, minY: centerY - side / 2, side, strokeWidth: (glyphStrokePx(size) * side) / size };
}

const NUMBER = /[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/y;

/** Lê um `d` de SVG, número a número: as bandeiras do arco podem vir grudadas ("0 011 1"). */
class PathReader {
  private at = 0;

  constructor(private readonly d: string) {}

  private skip(): void {
    while (this.at < this.d.length && " ,\n\t\r".includes(this.d.charAt(this.at))) this.at += 1;
  }

  command(): string | null {
    this.skip();
    const letter = this.d.charAt(this.at);
    if (!/[a-zA-Z]/.test(letter)) return null;
    this.at += 1;
    return letter;
  }

  hasNumber(): boolean {
    this.skip();
    return /[\d.+-]/.test(this.d.charAt(this.at));
  }

  number(): number {
    this.skip();
    NUMBER.lastIndex = this.at;
    const match = NUMBER.exec(this.d);
    if (!match) return Number.NaN;
    this.at = NUMBER.lastIndex;
    return Number(match[0]);
  }

  flag(): boolean {
    this.skip();
    const value = this.d.charAt(this.at) === "1";
    this.at += 1;
    return value;
  }
}

/** A caixa exata dos traços (sem a espessura), com os extremos de curvas e arcos; `null` sem nenhum traço. */
export function pathBounds(paths: readonly string[]): Bounds | null {
  const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const include = (x: number, y: number) => {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  };
  for (const d of paths) includePath(d, include);
  return Number.isFinite(bounds.minX) && Number.isFinite(bounds.minY) ? bounds : null;
}

type Include = (x: number, y: number) => void;

function includePath(d: string, include: Include): void {
  const reader = new PathReader(d);
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  // O segundo ponto de controle da curva anterior, para `S` e `T` espelharem.
  let cubic: [number, number] | null = null;
  let quadratic: [number, number] | null = null;

  for (let letter = reader.command(); letter; letter = reader.command()) {
    const type = letter.toUpperCase();
    if (type === "Z") {
      include(x, y);
      include(startX, startY);
      x = startX;
      y = startY;
      cubic = null;
      quadratic = null;
      continue;
    }
    const relative = letter !== type;
    let first = true;
    while (reader.hasNumber()) {
      const baseX = relative ? x : 0;
      const baseY = relative ? y : 0;
      let nextCubic: [number, number] | null = null;
      let nextQuadratic: [number, number] | null = null;
      let endX = x;
      let endY = y;
      if (type === "H") {
        endX = baseX + reader.number();
      } else if (type === "V") {
        endY = baseY + reader.number();
      } else if (type === "M" || type === "L") {
        endX = baseX + reader.number();
        endY = baseY + reader.number();
      } else if (type === "C" || type === "S") {
        const x1: number = type === "C" ? baseX + reader.number() : cubic ? 2 * x - cubic[0] : x;
        const y1: number = type === "C" ? baseY + reader.number() : cubic ? 2 * y - cubic[1] : y;
        const x2 = baseX + reader.number();
        const y2 = baseY + reader.number();
        endX = baseX + reader.number();
        endY = baseY + reader.number();
        includeCubic([x, y, x1, y1, x2, y2, endX, endY], include);
        nextCubic = [x2, y2];
      } else if (type === "Q" || type === "T") {
        const x1: number = type === "Q" ? baseX + reader.number() : quadratic ? 2 * x - quadratic[0] : x;
        const y1: number = type === "Q" ? baseY + reader.number() : quadratic ? 2 * y - quadratic[1] : y;
        endX = baseX + reader.number();
        endY = baseY + reader.number();
        // A quadrática é a cúbica com os controles a dois terços do caminho até o dela.
        includeCubic([x, y, x + (2 * (x1 - x)) / 3, y + (2 * (y1 - y)) / 3, endX + (2 * (x1 - endX)) / 3, endY + (2 * (y1 - endY)) / 3, endX, endY], include);
        nextQuadratic = [x1, y1];
      } else if (type === "A") {
        const rx = reader.number();
        const ry = reader.number();
        const rotation = reader.number();
        const large = reader.flag();
        const sweep = reader.flag();
        endX = baseX + reader.number();
        endY = baseY + reader.number();
        includeArc({ fromX: x, fromY: y, rx, ry, rotation, large, sweep, toX: endX, toY: endY }, include);
      } else {
        return;
      }
      if (type === "M" && first) {
        startX = endX;
        startY = endY;
      } else {
        include(x, y);
        include(endX, endY);
      }
      first = false;
      x = endX;
      y = endY;
      cubic = nextCubic;
      quadratic = nextQuadratic;
    }
  }
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

/** Onde a derivada de um eixo da cúbica zera, dentro de (0, 1). */
function cubicTurns(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  let roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) roots = [-c / b];
  } else {
    const delta = b * b - 4 * a * c;
    if (delta >= 0) roots = [(-b + Math.sqrt(delta)) / (2 * a), (-b - Math.sqrt(delta)) / (2 * a)];
  }
  return roots.filter((t) => t > 0 && t < 1);
}

function includeCubic(curve: readonly [number, number, number, number, number, number, number, number], include: Include): void {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = curve;
  for (const t of [...cubicTurns(x0, x1, x2, x3), ...cubicTurns(y0, y1, y2, y3)]) {
    include(cubicAt(x0, x1, x2, x3, t), cubicAt(y0, y1, y2, y3, t));
  }
}

interface Arc {
  fromX: number;
  fromY: number;
  rx: number;
  ry: number;
  rotation: number;
  large: boolean;
  sweep: boolean;
  toX: number;
  toY: number;
}

/** Os extremos do arco elíptico: o centro sai das pontas, como manda o apêndice do SVG (F.6.5). */
function includeArc(arc: Arc, include: Include): void {
  let rx = Math.abs(arc.rx);
  let ry = Math.abs(arc.ry);
  if (rx === 0 || ry === 0 || (arc.fromX === arc.toX && arc.fromY === arc.toY)) return;
  const phi = (arc.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const halfX = (arc.fromX - arc.toX) / 2;
  const halfY = (arc.fromY - arc.toY) / 2;
  const px = cos * halfX + sin * halfY;
  const py = -sin * halfX + cos * halfY;
  const scale = Math.sqrt((px * px) / (rx * rx) + (py * py) / (ry * ry));
  if (scale > 1) {
    rx *= scale;
    ry *= scale;
  }
  const numerator = rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px;
  const denominator = rx * rx * py * py + ry * ry * px * px;
  const factor = (arc.large === arc.sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator));
  const cx = (factor * rx * py) / ry;
  const cy = (-factor * ry * px) / rx;
  const centerX = cos * cx - sin * cy + (arc.fromX + arc.toX) / 2;
  const centerY = sin * cx + cos * cy + (arc.fromY + arc.toY) / 2;
  const start = Math.atan2((py - cy) / ry, (px - cx) / rx);
  const end = Math.atan2((-py - cy) / ry, (-px - cx) / rx);
  const full = 2 * Math.PI;
  let turn = (((end - start) % full) + full) % full;
  if (!arc.sweep) turn -= full;
  const horizontal = Math.atan2(-ry * sin, rx * cos);
  const vertical = Math.atan2(ry * cos, rx * sin);
  for (const angle of [horizontal, horizontal + Math.PI, vertical, vertical + Math.PI]) {
    const along = arc.sweep ? angle - start : start - angle;
    if (((along % full) + full) % full > Math.abs(turn)) continue;
    include(centerX + rx * Math.cos(angle) * cos - ry * Math.sin(angle) * sin, centerY + rx * Math.cos(angle) * sin + ry * Math.sin(angle) * cos);
  }
}
