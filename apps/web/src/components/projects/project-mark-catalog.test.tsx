import type { ProjectMarkCatalogDto } from "@repo/contracts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { glyphFrame } from "@/lib/projects/glyph-frame";
import { resetMarkCatalogStore } from "@/lib/projects/mark-catalog";
import { MARK_CATALOG } from "@/test/mark-catalog-fixture";
import { projectFixture } from "@/test/project-fixture";
import { ProjectMark } from "./project-line";

/**
 * O catálogo da marca visto de fora: o que a marca desenha para cada resposta da rede. Aqui o store começa vazio, como
 * num navegador que nunca abriu o app (os outros testes o recebem já carregado, ver `src/test/setup.ts`).
 */

const sun = projectFixture("p1", "timeline_project", false, { glyph: "sun", hue: 227 });
/** Um glifo que o catálogo dos testes não tem. */
const kite = { ...sun, glyph: "kite" };
const withKite: ProjectMarkCatalogDto = {
  ...MARK_CATALOG,
  version: "com-a-pipa",
  glyphs: [...MARK_CATALOG.glyphs, { id: "kite", label: "Pipa", category: "shapes", paths: ["M8 8h1"] }],
};

const net = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

// Cada chamada recebe uma resposta nova: o corpo de uma só se lê uma vez.
const serve = (catalog: ProjectMarkCatalogDto) =>
  net.mockImplementation(async () => new Response(JSON.stringify(catalog), { status: 200 }));
const serveNotModified = () => net.mockImplementation(async () => new Response(null, { status: 304 }));
const goOffline = () => net.mockImplementation(() => Promise.reject(new TypeError("sem rede")));

const drawn = (name = "timeline_project") =>
  [...screen.getByRole("img", { name }).querySelectorAll("svg path")].map((path) => path.getAttribute("d"));

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** O que sobra de um recarregamento da página: o que foi guardado no navegador, e nada da memória. */
function reload() {
  cleanup();
  resetMarkCatalogStore();
  net.mockReset();
}

const sentTag = () => new Headers(net.mock.calls[0][1]?.headers).get("If-None-Match");

/** Abre uma vez com o catálogo no ar, para que ele fique guardado. */
async function openedBefore() {
  serve(MARK_CATALOG);
  render(<ProjectMark project={sun} labelled />);
  await waitFor(() => expect(drawn()).toEqual(["M5 1h1"]));
  reload();
}

beforeEach(() => {
  resetMarkCatalogStore();
  window.localStorage.clear();
  net.mockReset();
  vi.stubGlobal("fetch", net);
});
afterEach(() => vi.unstubAllGlobals());

test("the mark reserves its space while the catalog is on the way, then draws the glyph of the catalog", async () => {
  serve({ ...MARK_CATALOG, grid: 32, strokeWidth: 2 });
  render(<ProjectMark project={sun} labelled />);

  const mark = screen.getByRole("img", { name: "timeline_project" });
  expect(mark).toHaveAttribute("data-project-mark");
  expect(mark.querySelector("svg")).toBeNull();
  expect(mark.style.getPropertyValue("--project-hue")).toBe("227");

  await waitFor(() => expect(drawn()).toEqual(["M5 1h1"]));
  const svg = screen.getByRole("img").querySelector("svg");
  // O enquadramento é o do desenho (`glyph-frame.test.ts`), não a grade inteira do catálogo.
  const frame = glyphFrame(["M5 1h1"], 16, 32);
  expect(svg).toHaveAttribute("viewBox", `${frame.minX} ${frame.minY} ${frame.side} ${frame.side}`);
  expect(svg).toHaveAttribute("stroke-width", `${frame.strokeWidth}`);
  // O navegador guarda o número do CSS com seis algarismos.
  expect(Number((svg as SVGSVGElement).style.strokeWidth)).toBeCloseTo(frame.strokeWidth, 5);
  expect((svg as SVGSVGElement).style.width).toBe("16px");
  expect((svg as SVGSVGElement).style.height).toBe("16px");
  expect(net.mock.calls.map(([url]) => url)).toEqual(["/api/projects/mark-catalog"]);
});

test("many marks on the screen ask for the catalog once", async () => {
  serve(MARK_CATALOG);
  render(
    <>
      <ProjectMark project={sun} labelled />
      <ProjectMark project={{ ...sun, id: "p2", name: "outro" }} labelled />
    </>,
  );

  await waitFor(() => expect(drawn()).toEqual(["M5 1h1"]));
  expect(drawn("outro")).toEqual(["M5 1h1"]);
  expect(net).toHaveBeenCalledTimes(1);
});

test("opening again draws from the kept catalog and asks only whether it changed", async () => {
  await openedBefore();
  serveNotModified();
  render(<ProjectMark project={sun} labelled />);

  expect(drawn()).toEqual(["M5 1h1"]);
  await settle();
  expect(net).toHaveBeenCalledTimes(1);
  expect(sentTag()).toBe(`"${MARK_CATALOG.version}"`);
  expect(drawn()).toEqual(["M5 1h1"]);
});

test("a catalog that changed replaces the kept one", async () => {
  await openedBefore();
  serve({ ...MARK_CATALOG, version: "outra", glyphs: [{ id: "sun", label: "Sol", category: "nature", paths: ["M9 9h1"] }] });
  render(<ProjectMark project={sun} labelled />);
  await waitFor(() => expect(drawn()).toEqual(["M9 9h1"]));

  reload();
  goOffline();
  render(<ProjectMark project={sun} labelled />);
  expect(drawn()).toEqual(["M9 9h1"]);
});

test("without network the kept catalog still draws the marks", async () => {
  await openedBefore();
  goOffline();
  render(<ProjectMark project={sun} labelled />);

  await settle();
  expect(net).toHaveBeenCalledTimes(1);
  expect(drawn()).toEqual(["M5 1h1"]);
});

test("without catalog and without network the mark stays empty, and the next one asks again", async () => {
  goOffline();
  const { rerender } = render(<ProjectMark project={sun} labelled />);
  await settle();
  expect(net).toHaveBeenCalledTimes(1);
  expect(drawn()).toEqual([]);

  serve(MARK_CATALOG);
  rerender(<ProjectMark key="de-novo" project={sun} labelled />);

  await waitFor(() => expect(drawn()).toEqual(["M5 1h1"]));
  expect(net).toHaveBeenCalledTimes(2);
});

test("a glyph the catalog does not know makes it be asked again, once", async () => {
  serve(MARK_CATALOG);
  const { rerender } = render(<ProjectMark project={sun} labelled />);
  await waitFor(() => expect(drawn()).toEqual(["M5 1h1"]));
  net.mockClear();

  serve(withKite);
  rerender(
    <>
      <ProjectMark project={kite} labelled />
      <ProjectMark project={{ ...kite, name: "outro" }} labelled />
    </>,
  );

  await waitFor(() => expect(drawn()).toEqual(["M8 8h1"]));
  expect(drawn("outro")).toEqual(["M8 8h1"]);
  expect(net).toHaveBeenCalledTimes(1);
});

test("a glyph the server does not know either is not asked over and over", async () => {
  serve(MARK_CATALOG);
  const { rerender } = render(<ProjectMark project={kite} labelled />);
  // A carga ao abrir e uma nova busca, pelo glifo que ela não trouxe.
  await settle();
  expect(net).toHaveBeenCalledTimes(2);

  rerender(<ProjectMark key="de-novo" project={kite} labelled />);
  await settle();

  expect(net).toHaveBeenCalledTimes(2);
  expect(drawn()).toEqual([]);
});

test("a kept value that is not a catalog is ignored", async () => {
  window.localStorage.setItem("braid-project-mark-catalog", '{"version":"x","glyphs":"quebrado"}');
  serve(MARK_CATALOG);
  render(<ProjectMark project={sun} labelled />);

  await waitFor(() => expect(drawn()).toEqual(["M5 1h1"]));
  expect(sentTag()).toBeNull();
});
