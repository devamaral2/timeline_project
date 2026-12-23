/**
 * Fixtures do uso grátis (spec #436, ticket #494): as respostas de `GET /api/ai/free-usage` e do seletor com o provedor `free`
 * (validadas pelos schemas do contrato) e os textos e as funções do web (`lib/providers/free-usage.ts`), para o Android dizer o
 * mesmo. O modelo é o apelido que o servidor oferece por padrão; nenhuma chave aparece aqui.
 */
import "../css-stub";
import type { FreeUsageDto, ModelOptionsDto } from "../../../packages/contracts/src/agent/model.dto";
import { freeUsageSchema } from "../../../packages/contracts/src/schemas";
import { chatOffText, FREE_USAGE_TEXTS, freeRowNote, freeUsageView } from "../../../apps/web/src/lib/providers/free-usage";
import { optionsOf } from "./model-companies";

const FREE_MODEL = "~deepseek/deepseek-flash-latest";

const limited = (used: number, limit: number): FreeUsageDto =>
  freeUsageSchema.parse({ status: "limited", model: FREE_MODEL, used, limit, remaining: Math.max(0, limit - used) });

const FRESH = limited(0, 10);
const SOME = limited(3, 10);
const LAST = limited(9, 10);
const SPENT = limited(10, 10);
const UNLIMITED = freeUsageSchema.parse({ status: "unlimited", model: FREE_MODEL });
const OFF = freeUsageSchema.parse({ status: "off" });

const USAGES: [string, FreeUsageDto][] = [
  ["fresh", FRESH],
  ["some", SOME],
  ["last", LAST],
  ["spent", SPENT],
  ["unlimited", UNLIMITED],
  ["off", OFF],
];

const ANTHROPIC = {
  id: "anthropic",
  name: "Anthropic",
  models: [{ id: "claude-sonnet-5-5", name: "Sonnet 5.5" }],
  defaultModel: "claude-sonnet-5-5",
};
const FREE_PROVIDER = { id: "free", name: "Grátis", models: [{ id: FREE_MODEL, name: "Modelo grátis" }], defaultModel: FREE_MODEL };
const FREE_PROVIDER_ADMIN = {
  ...FREE_PROVIDER,
  models: [...FREE_PROVIDER.models, { id: "google/gemini-4-neon", name: "Gemini 4 Neon" }],
};
const EFFORTS = ["low", "medium", "high", "max"];
const FREE_SELECTION = { provider: "free", model: FREE_MODEL, effort: "medium" };

/** O seletor de quem tem o modelo grátis: sem chave nenhuma, ele é o padrão; com a chave da Anthropic, o padrão dela vale. */
const options = (providers: unknown[], free: FreeUsageDto, selection: Record<string, string>): ModelOptionsDto =>
  optionsOf({ providers: providers as Parameters<typeof optionsOf>[0]["providers"], efforts: EFFORTS, default: selection, free });

const ANTHROPIC_SELECTION = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" };

const OPTIONS_FREE_ONLY = options([FREE_PROVIDER], SOME, FREE_SELECTION);
const OPTIONS_WITH_KEY = options([ANTHROPIC, FREE_PROVIDER], SOME, ANTHROPIC_SELECTION);
const OPTIONS_LAST = options([ANTHROPIC, FREE_PROVIDER], LAST, ANTHROPIC_SELECTION);
// Gastou o último: o servidor deixa de oferecer o provedor e diz que não resta nada.
const OPTIONS_SPENT_WITH_KEY = options([ANTHROPIC], SPENT, ANTHROPIC_SELECTION);
const OPTIONS_ADMIN = options([ANTHROPIC, FREE_PROVIDER_ADMIN], UNLIMITED, ANTHROPIC_SELECTION);

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) }));

const plainTexts = Object.fromEntries(Object.entries(FREE_USAGE_TEXTS).filter(([, value]) => typeof value === "string"));

export function freeUsageFixtures() {
  return {
    ...Object.fromEntries(USAGES.map(([name, usage]) => [`free-usage-${name}`, usage])),
    "free-options-only": OPTIONS_FREE_ONLY,
    "free-options-with-key": OPTIONS_WITH_KEY,
    "free-options-last": OPTIONS_LAST,
    "free-options-spent-with-key": OPTIONS_SPENT_WITH_KEY,
    "free-options-admin": OPTIONS_ADMIN,
    "free-usage-texts": {
      plain: plainTexts,
      used: cases(FREE_USAGE_TEXTS.used, [[3, 10, 7], [9, 10, 1], [0, 10, 10]]),
      spent: cases(FREE_USAGE_TEXTS.spent, [[10]]),
      rowRemaining: cases(FREE_USAGE_TEXTS.rowRemaining, [[1], [7], [10]]),
      chatOffSpent: cases(FREE_USAGE_TEXTS.chatOffSpent, [[10]]),
      view: USAGES.map(([name, usage]) => ({ name, usage, result: freeUsageView(usage) })),
      // O texto ao lado do modelo na folha do seletor: só o modelo grátis, e só enquanto o servidor diz que há uso grátis.
      rowNote: [
        ["free-only", OPTIONS_FREE_ONLY, "free", FREE_MODEL],
        ["with-key", OPTIONS_WITH_KEY, "free", FREE_MODEL],
        ["last", OPTIONS_LAST, "free", FREE_MODEL],
        ["admin", OPTIONS_ADMIN, "free", FREE_MODEL],
        ["admin-other-model", OPTIONS_ADMIN, "free", "google/gemini-4-neon"],
        ["other-provider", OPTIONS_WITH_KEY, "anthropic", "claude-sonnet-5-5"],
        ["same-model-other-provider", OPTIONS_WITH_KEY, "openrouter", FREE_MODEL],
        ["spent", OPTIONS_SPENT_WITH_KEY, "free", FREE_MODEL],
      ].map(([name, opts, provider, model]) => ({
        name,
        provider,
        model,
        result: freeRowNote(opts as ModelOptionsDto, provider as string, model as string) ?? null,
      })),
      chatOff: [null, undefined, ...USAGES.map(([, usage]) => usage)].map((free) => ({
        free: free ?? null,
        result: chatOffText(free as FreeUsageDto | null | undefined),
      })),
    },
  };
}
