import type { FreeUsageDto, ModelOptionsDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { chatOffText, freeRowNote, freeUsageView, FREE_USAGE_TEXTS } from "./free-usage";

const MODEL = "~deepseek/deepseek-flash-latest";
const limited = (used: number, limit = 10): FreeUsageDto => ({ status: "limited", model: MODEL, used, limit, remaining: Math.max(0, limit - used) });

test("sem o uso grátis neste ambiente não há o que mostrar", () => {
  expect(freeUsageView({ status: "off" })).toBeNull();
});

test("com saldo: o usado, o que resta e que o que sobrar segue no seletor mesmo com chave própria", () => {
  expect(freeUsageView(limited(3))).toEqual({
    state: "available",
    tone: "ok",
    badge: "Grátis",
    text: "Você usou 3 de 10 pedidos grátis. Restam 7.",
    hint: FREE_USAGE_TEXTS.available,
    used: 3,
    limit: 10,
  });
  expect(freeUsageView(limited(9))?.text).toBe("Você usou 9 de 10 pedidos grátis. Resta 1.");
});

test("esgotado: o aviso diz que acabou e leva a ligar um provedor", () => {
  expect(freeUsageView(limited(10))).toMatchObject({
    state: "spent",
    tone: "warning",
    badge: "Esgotado",
    text: "Você usou os seus 10 pedidos grátis. Salve a chave de um provedor abaixo para continuar.",
    used: 10,
    limit: 10,
  });
  // O limite baixou abaixo do usado: continua esgotado, e o texto não mente o total.
  expect(freeUsageView(limited(12, 10))).toMatchObject({ state: "spent", used: 12, limit: 10 });
});

test("o administrador vê que não tem limite", () => {
  expect(freeUsageView({ status: "unlimited", model: MODEL })).toEqual({
    state: "unlimited",
    tone: "ok",
    badge: "Sem limite",
    text: FREE_USAGE_TEXTS.unlimited,
    hint: FREE_USAGE_TEXTS.available,
  });
});

const options = (free: FreeUsageDto): ModelOptionsDto => ({
  providers: [{ id: "free", name: "Grátis", defaultModel: MODEL, models: [{ id: MODEL, name: "Modelo grátis" }] }],
  companies: [],
  efforts: ["medium"],
  default: { provider: "free", model: MODEL, effort: "medium" },
  free,
});

test("o seletor diz o que resta ao lado do modelo grátis, e só dele", () => {
  expect(freeRowNote(options(limited(3)), "free", MODEL)).toBe("restam 7");
  expect(freeRowNote(options(limited(9)), "free", MODEL)).toBe("resta 1");
  expect(freeRowNote(options({ status: "unlimited", model: MODEL }), "free", MODEL)).toBe("sem limite");
  // Outro modelo do mesmo provedor (o do administrador) e outro provedor não levam a nota.
  expect(freeRowNote(options({ status: "unlimited", model: MODEL }), "free", "x-ai/grok-4.7")).toBeUndefined();
  expect(freeRowNote(options(limited(3)), "openrouter", MODEL)).toBeUndefined();
  expect(freeRowNote({ ...options(limited(3)), free: undefined }, "free", MODEL)).toBeUndefined();
});

test("sem provedor ligado, o aviso do chat só fala do grátis quando ele acabou", () => {
  expect(chatOffText(null)).toBe("Nenhum provedor de modelos está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat.");
  expect(chatOffText({ status: "off" })).toBe(chatOffText(null));
  expect(chatOffText(limited(10))).toBe(
    "Você já usou os seus 10 pedidos grátis e nenhum provedor está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat.",
  );
});
