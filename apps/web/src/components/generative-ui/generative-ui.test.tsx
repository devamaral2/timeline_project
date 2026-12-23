import { fieldLabel } from "./form-model";
import { splitAnswer, USE_CASES } from "@repo/generative-ui";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { ChatAnswer } from "@/components/hub/chat-answer";
import GeneratedUi from "./GeneratedUi";

const programOf = (id: string) => {
  const useCase = USE_CASES.find((entry) => entry.id === id);
  return splitAnswer(useCase?.answer ?? "").find((part) => part.kind === "ui")?.source ?? "";
};

function draw(program: string, onSend?: (text: string) => void, streaming = false) {
  return render(<GeneratedUi program={program} streaming={streaming} onSend={onSend} />);
}

describe("a tela desenhada", () => {
  test.each(USE_CASES.map((useCase) => useCase.id))("o caso %s aparece inteiro, sem aviso de falha", (id) => {
    const { container } = draw(programOf(id), vi.fn());
    expect(container.textContent).not.toBe("");
    expect(screen.queryByText(/Não foi possível desenhar/)).toBeNull();
  });

  test("um botão manda a mensagem escrita pelo agente, e não o rótulo", () => {
    const onSend = vi.fn();
    draw(programOf("day-plan"), onSend);
    fireEvent.click(screen.getByRole("button", { name: "Treino à noite" }));
    expect(onSend).toHaveBeenCalledWith("Refaça o plano de amanhã com a corrida às 19h");
  });

  test("escolher um caminho manda o pedido dele", () => {
    const onSend = vi.fn();
    draw(programOf("options"), onSend);
    fireEvent.click(screen.getByRole("button", { name: "Escolher Terça e quinta, 7h" }));
    expect(onSend).toHaveBeenCalledWith("Crie a série curso de inglês toda terça e quinta às 7h, com 1 hora");
  });

  test("sem para onde mandar, e enquanto a resposta chega, nada se toca", () => {
    const { unmount } = draw(programOf("day-plan"));
    expect(screen.getByRole("button", { name: "Criar tudo" })).toBeDisabled();
    unmount();
    draw(programOf("day-plan"), vi.fn(), true);
    expect(screen.getByRole("button", { name: "Criar tudo" })).toBeDisabled();
  });

  test("o formulário cobra o que falta e depois manda tudo numa mensagem", () => {
    const onSend = vi.fn();
    draw(programOf("form"), onSend);
    fireEvent.click(screen.getByRole("button", { name: "Criar viagem" }));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText("Preencha este campo.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Destino"), { target: { value: "Recife" } });
    fireEvent.click(screen.getByRole("button", { name: "Hotel" }));
    fireEvent.click(screen.getByRole("button", { name: "Mala" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar viagem" }));
    expect(onSend).toHaveBeenCalledWith(
      "Crie uma viagem na minha agenda, com as tarefas de preparo:\n- Destino: Recife\n- Ida: 15/01/2027\n- Volta: 18/01/2027\n- Motivo: Lazer\n- Preparar: Hotel, Mala",
    );
  });

  test("um endereço que não é da web vira só texto", () => {
    draw('root = Panel([a, b])\na = Link("Abrir", "javascript:alert(1)")\nb = Link("Site", "https://example.com/x")');
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["https://example.com/x"]);
    expect(screen.getByText("Abrir")).toBeInTheDocument();
  });

  test("número sem unidade e lista incompleta não derrubam o resto", () => {
    draw('root = Panel([a, b, c])\na = Stats([Stat("Peso", 72.5)])\nb = BarChart(["Seg", "Ter"], [3])\nc = Text("fim")');
    expect(screen.getByText("72,5")).toBeInTheDocument();
    expect(screen.getByText("fim")).toBeInTheDocument();
  });

  test("um programa ilegível vira um aviso, nunca o código", async () => {
    const { container } = draw("isto nao e um programa");
    await waitFor(() => expect(screen.getByText(/Não foi possível desenhar/)).toBeInTheDocument());
    expect(container.textContent).not.toContain("isto nao e");
  });
});

test("no chat, o texto e a tela aparecem em ordem e o bloco não aparece como código", async () => {
  const onChoose = vi.fn();
  const { container } = render(<ChatAnswer text={USE_CASES[1].answer} onChoose={onChoose} />);
  expect(screen.getByText(/Montei o dia/)).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Criar tudo" }));
  expect(onChoose).toHaveBeenCalledWith("Crie na agenda de amanhã todas as tarefas do plano que ainda não existem");
  expect(container.querySelector("code")).toBeNull();
  expect(container.textContent).not.toContain("root =");
});

test.each([
  [{ label: "Orçamento", unit: "R$", required: true }, "Orçamento, em R$"],
  [{ label: "Quantas pessoas", unit: "pessoas", required: true }, "Quantas pessoas"],
  [{ label: "Destino", unit: "", required: false }, "Destino (opcional)"],
])("o rótulo do campo diz a unidade uma vez e marca o opcional: %o", (over, expected) => {
  expect(fieldLabel({ type: "number", initial: "", options: [], many: false, withTime: false, ...over })).toBe(expected);
});
