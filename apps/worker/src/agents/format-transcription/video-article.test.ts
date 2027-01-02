import { expect, test } from "vitest";
import { composeVideoArticle, isDailyReadingName, provisionalVideoTitle, readingSourceOf } from "./video-article";

const video = { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", videoId: "dQw4w9WgXcQ" };

test("o documento do vídeo tem o título provisório, a fonte YouTube e o texto", () => {
  expect(provisionalVideoTitle("dQw4w9WgXcQ")).toBe("Vídeo do YouTube (dQw4w9WgXcQ)");
  expect(composeVideoArticle(video, "Transcrição na fila")).toEqual({
    type: "youtube_transcript",
    name: "Vídeo do YouTube (dQw4w9WgXcQ)",
    body: `Fonte: [YouTube](${video.url})\n\nTranscrição na fila\n`,
    sourceUrl: video.url,
    provisionalName: "Vídeo do YouTube (dQw4w9WgXcQ)",
  });
});

test("o título real e o canal entram quando vêm; título em branco volta ao provisório", () => {
  expect(composeVideoArticle(video, "Texto", { title: " Entrevista ", byline: "Canal" })).toMatchObject({
    name: "Transcrição do vídeo Entrevista",
    body: `Fonte: [YouTube](${video.url}) · Canal\n\nTexto\n`,
  });
  expect(composeVideoArticle(video, "Texto", { title: "  ", byline: "" }).name).toBe("Vídeo do YouTube (dQw4w9WgXcQ)");
});

test("endereço que não é http(s) é um erro: o pedido gravado só tem o endereço canônico", () => {
  expect(() => composeVideoArticle({ url: "javascript:alert(1)", videoId: "dQw4w9WgXcQ" }, "x")).toThrow(/deixou de ser um endereço/);
});

test("a linha da fonte devolve o endereço de quem a montou, e a leitura do dia se reconhece sem acento nem caixa", () => {
  expect(readingSourceOf(composeVideoArticle(video, "x").body)).toBe(video.url);
  expect(readingSourceOf("Minhas anotações")).toBeNull();
  expect(isDailyReadingName("  leitura  DIARIA ")).toBe(true);
  expect(isDailyReadingName("Leitura")).toBe(false);
});
