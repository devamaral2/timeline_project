import { render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { TaskArtifactDto } from "@repo/contracts";
import { YOUTUBE_TRANSCRIPT_SAMPLE } from "@/lib/notes/summary-cards.samples";
import { taskFixture } from "@/test/fake-api/tasks";
import { TaskArtifactsSection } from "./TaskArtifactsSection";

vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: vi.fn(),
}));

const noop = () => undefined;

test("o detalhe da Leitura diária tem o botão 'Adicionar vídeo' na seção Artefatos", () => {
  render(<TaskArtifactsSection userId="u1" task={taskFixture({ id: "t1", name: "Leitura diária" })} onAddArtifact={noop} onVideoRequested={noop} />);

  expect(screen.getByRole("region", { name: "Artefatos" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Adicionar vídeo" })).toBeInTheDocument();
});

test("outra tarefa não tem o botão 'Adicionar vídeo'", () => {
  render(<TaskArtifactsSection userId="u1" task={taskFixture({ id: "t1", name: "Comprar pão" })} onAddArtifact={noop} onVideoRequested={noop} />);

  expect(screen.queryByRole("button", { name: "Adicionar vídeo" })).not.toBeInTheDocument();
});

test("sem a ação de reler a tarefa (leitura sem edição) o botão não aparece, nem na Leitura diária", () => {
  render(<TaskArtifactsSection userId="u1" task={taskFixture({ id: "t1", name: "Leitura diária" })} onAddArtifact={noop} />);

  expect(screen.queryByRole("button", { name: "Adicionar vídeo" })).not.toBeInTheDocument();
});

test("o resumo dentro da tarefa sai nas mesmas fichas do detalhe do artefato, sem ação preenchida", () => {
  const link = {
    relation: "creates",
    artifact: {
      id: "a1", name: "Vídeo", type: "youtube_transcript", global: false, data: { body: YOUTUBE_TRANSCRIPT_SAMPLE },
    },
  } as unknown as TaskArtifactDto;
  render(<TaskArtifactsSection userId="u1" task={{ ...taskFixture({ id: "t1", name: "Leitura diária" }), artifacts: [link] }} />);

  const content = screen.getByRole("article", { name: "Conteúdo da nota" });
  expect(within(content).getByRole("list", { name: "Em números" })).toBeInTheDocument();
  expect(within(content).getByRole("button", { name: "Ler a transcrição" }).className).not.toContain("primary");
});
