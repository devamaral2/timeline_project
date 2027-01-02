import type { ModelCompanyDto, ModelEffort, ModelSelection } from "@repo/contracts";
import { expect, test } from "vitest";
import {
  allowedCompanies, chooseConnection, chooseEntry, chooseLevel, chooseSwitch, chooseThinking, effortControl, EMPTY_MEMORY,
  isChosen, modelBlocks, openingBlock, pickerSubtitle, pickerSwitches, pickerTitle, searchModels, sentSelection, storedView,
} from "./rules";

const connection = (provider: string, model: string, efforts: ModelEffort[], extra: { fast?: boolean; ultracode?: boolean; noDataCollection?: true } = {}) => ({
  provider, name: provider === "claude_code" ? "Claude (local)" : provider, model, efforts, fast: false, ultracode: false, ...extra,
});

const STEPS: ModelEffort[] = ["low", "medium", "high", "xhigh", "max"];

const COMPANIES: ModelCompanyDto[] = [
  {
    id: "openai", name: "OpenAI",
    models: [{ id: "openai/gpt-6", name: "GPT-6 Sol", connections: [connection("openrouter", "openai/gpt-6", ["low", "medium", "high"], { noDataCollection: true })] }],
  },
  {
    id: "anthropic", name: "Anthropic",
    models: [
      {
        id: "anthropic/claude-opus", name: "Claude Opus 5.5",
        connections: [
          connection("claude_code", "opus", STEPS, { fast: true, ultracode: true }),
          connection("anthropic", "claude-opus", STEPS),
          connection("openrouter", "anthropic/claude-opus", ["none", ...STEPS], { noDataCollection: true }),
        ],
      },
      { id: "anthropic/claude-toggle", name: "Claude Toggle", connections: [connection("anthropic", "claude-toggle", ["none", "high"])] },
      { id: "anthropic/claude-one", name: "Claude One", connections: [connection("anthropic", "claude-one", ["high"])] },
      { id: "anthropic/claude-none", name: "Claude None", connections: [connection("anthropic", "claude-none", [])] },
    ],
  },
  { id: "deepseek", name: "DeepSeek", models: [{ id: "free/flash", name: "DeepSeek Flash", connections: [{ ...connection("free", "flash", ["low", "medium"]), name: "Grátis" }] }] },
];

const at = (provider: string, model: string, effort: ModelEffort = "medium"): ModelSelection => ({ provider, model, effort });
const names = (companies: readonly ModelCompanyDto[]) => companies.flatMap((company) => company.models.map((model) => model.name));
const providers = (companies: readonly ModelCompanyDto[]) => [...new Set(companies.flatMap((c) => c.models.flatMap((m) => m.connections.map((x) => x.provider))))];
const model = (name: string) => {
  const found = COMPANIES.flatMap((company) => company.models).find((item) => item.name === name);
  if (!found) throw new Error(name);
  return found;
};

test("cada alvo só vê o que o servidor aceita para ele", () => {
  expect(providers(allowedCompanies(COMPANIES, "conversation"))).toEqual(["openrouter", "claude_code", "anthropic", "free"]);
  expect(providers(allowedCompanies(COMPANIES, "agent"))).toEqual(["openrouter", "claude_code", "anthropic"]);
  expect(providers(allowedCompanies(COMPANIES, "default"))).toEqual(["openrouter", "anthropic"]);
  // O Subagente não roda no Claude (local).
  expect(providers(allowedCompanies(COMPANIES, "helper"))).toEqual(["openrouter", "anthropic"]);
  for (const kind of ["router", "checker"] as const) {
    const restricted = allowedCompanies(COMPANIES, kind, ["openrouter"]);
    expect(providers(restricted)).toEqual(["openrouter"]);
    expect(names(restricted)).toEqual(["GPT-6 Sol", "Claude Opus 5.5"]);
  }
});

test("outro modelo mantém a conexão pedida quando a oferece, senão leva a primeira, e o nível pedido segue", () => {
  const first = chooseEntry(null, model("Claude Opus 5.5"), COMPANIES, EMPTY_MEMORY);
  expect(first?.asked).toEqual(at("claude_code", "opus"));
  // Sem a conexão atual no modelo novo, vale a primeira; a pedida volta no modelo que a tem.
  const onGpt = chooseEntry(at("anthropic", "claude-opus", "xhigh"), model("GPT-6 Sol"), COMPANIES, EMPTY_MEMORY)!;
  expect(onGpt.asked).toEqual(at("openrouter", "openai/gpt-6", "xhigh"));
  expect(chooseEntry(onGpt.asked, model("Claude Opus 5.5"), COMPANIES, onGpt.memory)?.asked).toEqual(at("anthropic", "claude-opus", "xhigh"));
  // Tocar no que já está escolhido não troca nada.
  expect(chooseEntry(at("anthropic", "claude-opus"), model("Claude Opus 5.5"), COMPANIES, EMPTY_MEMORY)).toBeUndefined();

  const tapped = chooseConnection(at("claude_code", "opus"), model("Claude Opus 5.5").connections[2]!, COMPANIES, EMPTY_MEMORY);
  expect(tapped.asked).toEqual(at("openrouter", "anthropic/claude-opus"));
  const other = chooseEntry(at("anthropic", "claude-one"), model("Claude Opus 5.5"), COMPANIES, tapped.memory);
  expect(other?.asked).toEqual(at("openrouter", "anthropic/claude-opus"));
});

test("o nível pedido fica guardado num modelo que não o aceita e volta quando cabe", () => {
  const asked = at("openrouter", "anthropic/claude-opus", "xhigh");
  const onGpt = chooseEntry(asked, model("GPT-6 Sol"), COMPANIES, EMPTY_MEMORY)!;
  expect(sentSelection(onGpt.asked, COMPANIES, onGpt.memory).effort).toBe("high");
  const back = chooseEntry(onGpt.asked, model("Claude Opus 5.5"), COMPANIES, onGpt.memory)!;
  expect(sentSelection(back.asked, COMPANIES, back.memory).effort).toBe("xhigh");
});

test("Pensar antes de responder liga por padrão, desligar manda nenhum e não muda o nível pedido", () => {
  const picked = chooseEntry(at("claude_code", "opus", "max"), model("Claude Toggle"), COMPANIES, EMPTY_MEMORY)!;
  expect(sentSelection(picked.asked, COMPANIES, picked.memory).effort).toBe("high");
  const off = chooseThinking(picked.asked, "anthropic/claude-toggle", false, picked.memory);
  expect(sentSelection(off.asked, COMPANIES, off.memory).effort).toBe("none");
  expect(off.asked.effort).toBe("max");
});

test("o Ultracode segue a conexão e o Modo rápido segue o modelo", () => {
  const start = at("claude_code", "opus");
  const fast = chooseSwitch(start, "fast", true, EMPTY_MEMORY);
  const ultra = chooseSwitch(fast.asked, "ultracode", true, fast.memory);
  expect(ultra.asked).toEqual({ ...start, fast: true, ultracode: true });

  const away = chooseEntry(ultra.asked, model("Claude Toggle"), COMPANIES, ultra.memory)!;
  expect(away.asked).not.toHaveProperty("fast");
  expect(away.asked).not.toHaveProperty("ultracode");
  const back = chooseEntry(away.asked, model("Claude Opus 5.5"), COMPANIES, away.memory)!;
  expect(back.asked).toEqual({ ...start, fast: true, ultracode: true });

  expect(chooseSwitch(back.asked, "fast", false, back.memory).asked).not.toHaveProperty("fast");
});

test("\"Não coletar meus dados\" segue o OpenRouter em todo modelo dele, e não vai por outra conexão", () => {
  const on = chooseSwitch(at("openrouter", "openai/gpt-6"), "noDataCollection", true, EMPTY_MEMORY);
  const private_ = chooseEntry(on.asked, model("Claude Opus 5.5"), COMPANIES, on.memory)!;
  expect(private_.asked).toEqual({ ...at("openrouter", "anthropic/claude-opus"), noDataCollection: true });

  const away = chooseConnection(private_.asked, model("Claude Opus 5.5").connections[1]!, COMPANIES, private_.memory);
  expect(away.asked).toEqual(at("anthropic", "claude-opus"));
  const back = chooseConnection(away.asked, model("Claude Opus 5.5").connections[2]!, COMPANIES, away.memory);
  expect(sentSelection(back.asked, COMPANIES, back.memory)).toEqual({ ...at("openrouter", "anthropic/claude-opus"), noDataCollection: true });

  const off = chooseSwitch(back.asked, "noDataCollection", false, back.memory);
  expect(chooseEntry(off.asked, model("GPT-6 Sol"), COMPANIES, off.memory)?.asked).toEqual(at("openrouter", "openai/gpt-6"));
});

test("o modelo que saiu da lista leva \"Não coletar meus dados\" para o que entra no lugar dele", () => {
  const retired = { ...at("openrouter", "sumiu/modelo"), noDataCollection: true };
  const view = storedView(retired, COMPANIES, EMPTY_MEMORY);
  expect(chooseEntry(view.asked, model("GPT-6 Sol"), COMPANIES, view.memory)?.asked).toEqual({ ...at("openrouter", "openai/gpt-6"), noDataCollection: true });
});

test("o que o servidor guardou mantém o nível pedido enquanto resulta nele", () => {
  const asked = chooseLevel(at("openrouter", "openai/gpt-6"), "max", EMPTY_MEMORY).memory;
  expect(storedView(at("openrouter", "openai/gpt-6", "high"), COMPANIES, asked).asked?.effort).toBe("max");
  expect(storedView(at("openrouter", "openai/gpt-6", "low"), COMPANIES, asked).asked?.effort).toBe("low");
  const off = storedView(at("anthropic", "claude-toggle", "none"), COMPANIES, EMPTY_MEMORY);
  expect(sentSelection(off.asked!, COMPANIES, off.memory).effort).toBe("none");
  expect(off.asked?.effort).toBe("medium");
});

test("o controle de esforço depende do alvo e do modelo", () => {
  const control = (kind: "conversation" | "agent" | "router", asked: ModelSelection | null) =>
    effortControl({ kind, asked, companies: COMPANIES, memory: EMPTY_MEMORY, conversation: { sent: at("claude_code", "opus"), companies: COMPANIES } });
  expect(control("agent", at("claude_code", "opus"))).toEqual({ kind: "steps", levels: STEPS, chosen: "medium" });
  expect(control("agent", at("anthropic", "claude-toggle"))).toEqual({ kind: "think", on: true });
  expect(control("agent", at("anthropic", "claude-one"))).toEqual({ kind: "text", text: "Este modelo trabalha sempre com esforço alto." });
  expect(control("agent", at("anthropic", "claude-none"))).toEqual({ kind: "text", text: "Este modelo não tem ajuste de esforço." });
  expect(control("agent", null)).toEqual({ kind: "text", text: "Segue a conversa: esforço médio." });
  expect(control("router", null)).toEqual({ kind: "text", text: "Por privacidade, aqui só valem os modelos pelo OpenRouter." });
});

test("as chaves só aparecem onde funcionam", () => {
  const ids = (kind: "agent" | "checker" | "conversation", asked: ModelSelection | null) => pickerSwitches(kind, asked, COMPANIES).map((item) => item.id);
  expect(ids("conversation", at("claude_code", "opus"))).toEqual(["ultracode", "fast"]);
  expect(ids("conversation", at("anthropic", "claude-opus"))).toEqual([]);
  expect(ids("conversation", at("openrouter", "anthropic/claude-opus"))).toEqual(["noDataCollection"]);
  expect(ids("checker", at("claude_code", "opus"))).toEqual([]);
  expect(ids("checker", at("openrouter", "anthropic/claude-opus"))).toEqual([]);
  expect(ids("agent", null)).toEqual([]);
});

test("o título e o subtítulo dizem de quem é o modelo", () => {
  expect(pickerTitle({ kind: "agent", name: "Programador", icon: "code", origin: "programmer" })).toBe("Modelo do programador");
  expect(pickerTitle({ kind: "agent", name: "Dev", icon: "code", origin: "programmer" })).toBe("Modelo de Dev");
  expect(pickerTitle({ kind: "agent", name: "", icon: "lightbulb" })).toBe("Modelo do novo agente");
  const conversation = { sent: at("anthropic", "claude-one"), companies: COMPANIES };
  expect(pickerSubtitle("agent", null, COMPANIES, conversation)).toEqual({ company: "anthropic", name: "Claude One", note: "da conversa" });
  expect(pickerSubtitle("router", null, COMPANIES, conversation)).toEqual({ name: "Modelo do app" });
  expect(pickerSubtitle("conversation", at("claude_code", "opus"), COMPANIES, null))
    .toEqual({ company: "anthropic", name: "Claude Opus 5.5", note: "Claude (local)" });
});

test("as abas: os favoritos na ordem guardada e só os provedores ligados, cada um com os modelos dele", () => {
  const blocks = modelBlocks(COMPANIES, ["anthropic/claude-one", "openai/gpt-6"]);
  expect(blocks.map((block) => [block.id, block.count])).toEqual([["favorites", 3], ["claude_code", 1], ["anthropic", 4], ["openrouter", 2]]);
  expect(blocks[0]!.rows.map((row) => row.model.name)).toEqual(["DeepSeek Flash", "Claude One", "GPT-6 Sol"]);
  for (const block of blocks.slice(1)) {
    for (const row of block.rows) expect(row.model.connections.map((item) => item.provider)).toEqual([block.id]);
  }
});

test("o modelo grátis fica no alto dos favoritos, uma vez só, e só onde o alvo o aceita", () => {
  const names = (kind: "conversation" | "agent", favorites: string[]) =>
    modelBlocks(allowedCompanies(COMPANIES, kind), favorites)[0]!.rows.map((row) => row.model.name);
  expect(names("conversation", [])).toEqual(["DeepSeek Flash"]);
  expect(names("conversation", ["openai/gpt-6", "free/flash"])).toEqual(["DeepSeek Flash", "GPT-6 Sol"]);
  expect(names("agent", ["free/flash"])).toEqual([]);
});

test("o mesmo modelo por dois provedores só leva a marca na aba da conexão escolhida, e a folha abre nela", () => {
  const blocks = modelBlocks(COMPANIES, []);
  const asked = at("claude_code", "opus");
  const markedIn = blocks.filter((block) => block.rows.some((row) => isChosen(row.model, asked))).map((block) => block.id);
  expect(markedIn).toEqual(["claude_code"]);
  expect(openingBlock(blocks, asked)).toBe("claude_code");
  expect(openingBlock(blocks, at("anthropic", "claude-opus"))).toBe("anthropic");
  // Um favorito escolhido abre nos favoritos; sem escolha, os favoritos se há algum, ou o primeiro provedor.
  expect(openingBlock(modelBlocks(COMPANIES, ["anthropic/claude-opus"]), asked)).toBe("favorites");
  expect(openingBlock(modelBlocks(COMPANIES, ["openai/gpt-6"]), null)).toBe("favorites");
  // O modelo grátis está sempre nos favoritos: a folha abre neles com ele escolhido ou sem escolha nenhuma.
  expect(openingBlock(blocks, at("free", "flash"))).toBe("favorites");
  expect(openingBlock(blocks, null)).toBe("favorites");
  expect(openingBlock(modelBlocks(COMPANIES.slice(0, 2), []), null)).toBe("claude_code");
  expect(openingBlock(modelBlocks([], []), null)).toBe("favorites");
});

test("a busca ignora acentos e ordena pelo favorito, pelo início da palavra e do nome curto", () => {
  const all = COMPANIES.flatMap((company) => company.models.map((model) => ({ company, model })));
  const found = (query: string, favorites: string[] = []) => searchModels(all, favorites, query).map((entry) => entry.model.name);
  expect(found("GRATIS")).toEqual(["DeepSeek Flash"]);
  // "op" também está dentro de "Anthropic": quem tem o termo no começo de uma palavra vem antes.
  expect(found("anthropic op")[0]).toBe("Claude Opus 5.5");
  // "o" começa o nome curto de Opus e One; o favorito vem antes de todos.
  expect(found("o")[0]).toBe("Claude Opus 5.5");
  expect(found("claude", ["anthropic/claude-none"])[0]).toBe("Claude None");
  expect(found("nada assim")).toEqual([]);
  expect(found("  ")).toEqual([]);
});
