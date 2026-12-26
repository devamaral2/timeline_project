import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { useAgentChat } from "@/lib/agent-chat/use-agent-chat";
import { AgentChatPanel } from "./agent-chat-panel";

const { start, stop, cancel, speech } = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
  speech: { listening: false, heard: "", onSilence: (_transcript: string) => {} },
}));

vi.mock("@/lib/speech/use-speech-recognition", () => ({
  useSpeechRecognition: (options: { onSilenceTranscript: (transcript: string) => void }) => {
    speech.onSilence = options.onSilenceTranscript;
    return { supported: true, listening: speech.listening, interim: "", heard: speech.heard, error: null, start, stop, cancel };
  },
}));

type Chat = ReturnType<typeof useAgentChat>;

function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    messages: [],
    pending: null,
    traces: [],
    others: [],
    conversation: null,
    readOnly: false,
    localResponder: undefined,
    taskId: null,
    openConversation: async () => {},
    openTarget: null,
    consumeOpenTarget: () => {},
    review: null,
    toggleReview: async () => {},
    conversationModel: undefined,
    conversationRoute: null,
    ready: true,
    userId: "user-1",
    recover: async () => {},
    agentMode: null,
    model: { options: null, selection: null, memory: { thinkOff: {}, ultracode: {}, fast: {} }, favorites: [], status: "idle", chooseProvider: () => {}, choose: () => {}, local: null, chooseLocal: () => {}, toggleFavorite: () => {}, load: async () => {} },
    send: () => false,
    answer: () => false,
    retry: () => {},
    refused: null,
    cancel: () => {},
    followContinuation: async () => {},
    startNewConversation: () => {},
    ...overrides,
  };
}

beforeEach(() => {
  start.mockReset();
  cancel.mockReset();
  speech.listening = false;
  speech.heard = "";
});

test("the chat opens listening once the session is ready, even if it arrives after the panel", () => {
  const { rerender } = render(<AgentChatPanel chat={chat({ ready: false })} signedOut={false} listenOnOpen />);
  expect(start).not.toHaveBeenCalled();

  rerender(<AgentChatPanel chat={chat({ ready: true })} signedOut={false} listenOnOpen />);
  expect(start).toHaveBeenCalledTimes(1);
});

test("stopping the microphone or waiting for an answer does not start it again", () => {
  const { rerender } = render(<AgentChatPanel chat={chat()} signedOut={false} listenOnOpen />);
  expect(start).toHaveBeenCalledTimes(1);

  rerender(<AgentChatPanel chat={chat({ pending: { id: "pedido-1" } })} signedOut={false} listenOnOpen />);
  rerender(<AgentChatPanel chat={chat()} signedOut={false} listenOnOpen />);
  expect(start).toHaveBeenCalledTimes(1);
});

test("the first key stops listening and keeps what was already heard in the field", () => {
  const { rerender } = render(<AgentChatPanel chat={chat()} signedOut={false} listenOnOpen />);
  speech.listening = true;
  speech.heard = "almoço às sete";
  cancel.mockImplementation(() => {
    speech.listening = false;
  });
  rerender(<AgentChatPanel chat={chat()} signedOut={false} listenOnOpen />);

  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  expect(textbox).toHaveValue("almoço às sete");

  fireEvent.keyDown(textbox, { key: "a" });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(textbox).toHaveValue("almoço às sete");
  expect(start).toHaveBeenCalledTimes(1);
});

test("o que a voz poe alem do limite nao e enviado sozinho: fica no campo, com o aviso do corte", () => {
  const send = vi.fn(() => true);
  const { rerender } = render(<AgentChatPanel chat={chat({ send })} signedOut={false} listenOnOpen />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  fireEvent.change(textbox, { target: { value: "a".repeat(11_990) } });

  act(() => speech.onSilence("e mais esta frase que nao cabe"));
  rerender(<AgentChatPanel chat={chat({ send })} signedOut={false} listenOnOpen />);

  expect(send).not.toHaveBeenCalled();
  expect((textbox as HTMLTextAreaElement).value).toHaveLength(12_000);
  expect(screen.getByRole("alert")).toHaveTextContent("O texto foi cortado: o limite é de 12.000 caracteres.");
});
