import { expect, test } from "vitest";
import { ARTIFACT_TYPE_ORDER, artifactActor, artifactTypeLabel } from "./artifact-model";

test("skill, agente e roteador são notas de agentes; as demais são da pessoa", () => {
  expect((["skill", "agent", "router"] as const).map(artifactActor)).toEqual(["agent", "agent", "agent"]);
  expect((["text", "food", "sleep", "training", "workout"] as const).map(artifactActor)).toEqual(["human", "human", "human", "human", "human"]);
});

test("notícias, resumo de e-mail, resumo de WhatsApp e transcrição são da pessoa, ainda que o agente os crie", () => {
  expect((["news", "email_summary", "whatsapp_summary", "youtube_transcript", "web_page"] as const).map(artifactActor)).toEqual(["human", "human", "human", "human", "human"]);
});

test("na ordem dos tipos, os de texto livre vêm juntos, logo depois da nota", () => {
  expect(ARTIFACT_TYPE_ORDER.slice(0, 7)).toEqual(["text", "news", "email_summary", "whatsapp_summary", "youtube_transcript", "web_page", "food"]);
  expect((["news", "email_summary", "whatsapp_summary", "youtube_transcript", "web_page"] as const).map(artifactTypeLabel)).toEqual(["Notícias", "Resumo de e-mail", "Resumo de WhatsApp", "Transcrição", "Página"]);
});
