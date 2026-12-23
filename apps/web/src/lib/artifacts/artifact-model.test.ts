import { expect, test } from "vitest";
import { artifactTypeHue, artifactTypeLabel, artifactTypeName } from "./artifact-model";

test("todo tipo de artefato conhecido tem um matiz válido", () => {
  const hues = [
    "text",
    "image",
    "video",
    "audio",
    "pdf",
    "web_clip",
    "code",
    "news",
    "email_summary",
    "youtube_transcript",
    "food",
    "sleep",
    "training",
    "workout",
    "skill",
    "agent",
    "router",
  ].map((type) => artifactTypeHue({ type }));

  expect(hues.every((hue) => hue !== null)).toBe(true);
  expect(hues.every((hue) => (hue as number) >= 0 && (hue as number) < 360)).toBe(true);
});

test("o tipo desconhecido cai na cápsula neutra e no nome Artefato", () => {
  expect(artifactTypeHue({ type: "hologram" })).toBeNull();
  expect(artifactTypeName({ type: "hologram" })).toBe("Artefato");
});

test("o nome conhecido continua o rótulo em português", () => {
  expect(artifactTypeName({ type: "youtube_transcript" })).toBe("Transcrição");
  expect(artifactTypeLabel("food")).toBe("Refeição");
});
