import { youtubeVideoLinkOf } from "@repo/contracts/youtube";
import { capturePage, type CapturedPage } from "./page";
import { captureVideo, type CapturedVideo } from "./video";

/** O que a aba tem para guardar: uma página lida ou um vídeo do YouTube. */
export type Captured = CapturedPage | CapturedVideo;

/**
 * O script que a extensão injeta na página. Ele só deixa a função pronta; quem
 * a chama é a aba da extensão, numa segunda injeção, porque o valor devolvido
 * por um arquivo injetado depende de como o bundle termina.
 */
declare global {
  var __candeiaCapture: (() => Promise<Captured>) | undefined;
}

globalThis.__candeiaCapture = async () => {
  const video = youtubeVideoLinkOf(location.href);
  return video ? captureVideo(video.canonical, video.id) : capturePage(document, location.href);
};
