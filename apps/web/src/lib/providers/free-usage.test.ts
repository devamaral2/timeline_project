import type { FreeUsageDto, ModelOptionsDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { chatOffText, freeRowNote } from "./free-usage";

const MODEL = "~deepseek/deepseek-flash-latest";
const limited = (used: number, limit = 10): FreeUsageDto => ({ status: "limited", model: MODEL, used, limit, remaining: Math.max(0, limit - used) });

const options = (free: FreeUsageDto): ModelOptionsDto => ({
  companies: [],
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
