// @vitest-environment jsdom
import { expect, test } from "vitest";
import { dayOf, metadataOf } from "./metadata";
import { captureVideo, readVideo } from "./video";

const ID = "dQw4w9WgXcQ";
const URL_OF = `https://www.youtube.com/watch?v=${ID}`;
const watch = (id = ID) => `<html><head><meta property="og:title" content="O Caso Meteoro, episódio 5"><meta property="og:description" content="Descrição cor..."></head>
  <body><div itemscope><meta itemprop="identifier" content="${id}"><meta itemprop="datePublished" content="2026-12-30T04:00:00-08:00">
  <span itemprop="author" itemscope><link itemprop="url" href="http://www.youtube.com/@AntiCast"><link itemprop="name" content="AntiCast"></span></div>
  <script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"${id}","shortDescription":"O quinto \\"episódio\\".\\nCom entrevistas.\\n\\nAssine: https://x.example"}};</script></body></html>`;

test("do vídeo saem o título, o canal, o dia e o primeiro parágrafo da descrição inteira", () => {
  expect(readVideo(watch(), ID, URL_OF)).toEqual({
    kind: "video",
    url: URL_OF,
    title: "O Caso Meteoro, episódio 5",
    metadata: { author: "AntiCast", publishedOn: "2026-12-30", summary: 'O quinto "episódio".\nCom entrevistas.' },
  });
});

test("a página de outro vídeo, fora do ar ou sem rede deixa só o endereço", async () => {
  const only = { kind: "video", url: URL_OF };
  const answering = (response: () => Response) => (async () => response()) as typeof fetch;
  expect(await captureVideo(URL_OF, ID, answering(() => new Response(watch("aaaaaaaaaaa"))))).toEqual(only);
  expect(await captureVideo(URL_OF, ID, answering(() => new Response("", { status: 429 })))).toEqual(only);
  expect(await captureVideo(URL_OF, ID, answering(() => { throw new TypeError("Failed to fetch"); }))).toEqual(only);
  expect(await captureVideo(URL_OF, ID, answering(() => new Response(watch())))).toMatchObject({ title: "O Caso Meteoro, episódio 5" });
});

test("a data só entra quando é um dia que existe, e um metadado vazio não entra", () => {
  expect(dayOf("2026-12-30")).toBe("2026-12-30");
  for (const text of ["2026-02-30", "30/12/2026", "ontem", "", null]) expect(dayOf(text)).toBeUndefined();
  expect(metadataOf({ author: "  Ana \n Lima ", publishedOn: "?", summary: "  " })).toEqual({ author: "Ana Lima" });
  expect(metadataOf({})).toBeUndefined();
});
