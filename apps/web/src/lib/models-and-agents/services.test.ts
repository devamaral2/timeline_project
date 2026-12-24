import type { PersonAgentDto } from "@repo/contracts";
import type { DefaultModelDto, ProviderDto } from "@repo/contracts/providers";
import type { VaultKeyDto } from "@repo/contracts/vault";
import { describe, expect, test } from "vitest";
import { computerGroups } from "@/lib/machines/models";
import { machineFixture, machineModelFixture } from "@/test/fake-api/machines";
import {
  agentsSummary, currentModel, offeredServices, rowBadges, searchServices, serviceList, serviceNews, wayStatus,
} from "./services";

const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto => ({
  lastFour: "4f2a", status: "valid", checkFailed: false, savedAt: "2026-12-21T12:00:00.000Z", checkedAt: "2026-12-21T12:00:01.000Z", ...patch,
});

const provider = (id: string, name: string, patch: Partial<ProviderDto> = {}): ProviderDto => ({
  id, name, defaultModel: "m", models: [{ id: "m", name: "Modelo M", efforts: ["low", "medium", "high"] }],
  connected: false, current: null, candidate: null, ...patch,
});

/** Como o worker publica: em ordem de nome. */
const PUBLISHED = [
  provider("ant-ling", "Ant Ling"), provider("anthropic", "Anthropic"), provider("google", "Google"), provider("groq", "Groq"),
  provider("openai", "OpenAI"), provider("opencode-go", "OpenCode Go"), provider("opencode", "OpenCode Zen"),
  provider("openrouter", "OpenRouter"), provider("xai", "xAI"), provider("zeta", "Zeta"),
];

const names = (services: readonly { name: string }[]) => services.map((service) => service.name);

describe("os serviços", () => {
  test("seguem a ordem do desenho, os demais na ordem de nome, com OpenCode Zen e Go num serviço só", () => {
    const services = serviceList(PUBLISHED, []);
    expect(names(services)).toEqual(["Anthropic", "OpenCode", "OpenRouter", "Groq", "OpenAI", "xAI", "Google", "Ant Ling", "Zeta"]);
    const opencode = services[1]!;
    expect(opencode.plan?.id).toBe("opencode-go");
    expect(opencode.api?.id).toBe("opencode");
  });

  test("o Claude (local) entra na Anthropic, mesmo sem a chave dela no catálogo", () => {
    const services = serviceList([provider("groq", "Groq")], ["anthropic"]);
    expect(names(services)).toEqual(["Anthropic", "Groq"]);
    expect(services[0]).toMatchObject({ local: true, connected: true });
    expect(serviceList([], [])).toEqual([]);
  });

  test("ligado é quem tem chave aceita, chave recusada ou o programa local; só conferindo ainda não é", () => {
    const connected = (patch: Partial<ProviderDto>) => serviceList([provider("groq", "Groq", patch)], [])[0]!.connected;
    expect(connected({ current: key() })).toBe(true);
    expect(connected({ current: key({ status: "rejected" }) })).toBe(true);
    expect(connected({ candidate: key({ status: "rejected" }) })).toBe(true);
    expect(connected({ candidate: key({ status: "checking", checkedAt: null }) })).toBe(false);
    expect(connected({})).toBe(false);
  });

  test("para ligar: OpenAI, xAI e Google na frente e três à vista; com o grátis acabado, quatro, Anthropic na frente", () => {
    const services = serviceList(PUBLISHED, []);
    const normal = offeredServices(services, false);
    expect(names(normal.all).slice(0, 5)).toEqual(["OpenAI", "xAI", "Google", "Anthropic", "OpenCode"]);
    expect(normal.shown).toBe(3);
    const spent = offeredServices(services, true);
    expect(names(spent.all).slice(0, 4)).toEqual(["Anthropic", "OpenAI", "OpenRouter", "OpenCode"]);
    expect(spent.shown).toBe(4);
  });

  test("um serviço da frente já ligado dá o lugar ao seguinte", () => {
    const services = serviceList(PUBLISHED.map((item) => (item.id === "openai" ? { ...item, current: key() } : item)), []);
    const unlinked = services.filter((service) => !service.connected);
    expect(names(offeredServices(unlinked, false).all).slice(0, 3)).toEqual(["xAI", "Google", "Anthropic"]);
  });
});

describe("a busca", () => {
  const services = serviceList(PUBLISHED.map((item) => (item.id === "openrouter" ? { ...item, current: key() } : item)), ["anthropic"]);

  test("cada termo é o início de uma palavra; quem começa com o primeiro vem antes, depois os ligados", () => {
    expect(names(searchServices(services, "open"))).toEqual(["OpenRouter", "OpenCode", "OpenAI"]);
    // "gro" também começa o apelido "grok" da xAI: o nome vem antes.
    expect(names(searchServices(services, "gro"))).toEqual(["Groq", "xAI"]);
    expect(names(searchServices(services, "router"))).toEqual([]);
  });

  test("acha pelo plano do OpenCode, pelo Claude local e pelo Grok; a caixa não conta", () => {
    expect(names(searchServices(services, "go plano"))).toEqual(["OpenCode"]);
    expect(names(searchServices(services, "claude"))).toEqual(["Anthropic"]);
    expect(names(searchServices(services, "grok"))).toEqual(["xAI"]);
    expect(names(searchServices(services, "OPENAI"))).toEqual(["OpenAI"]);
  });

  test("sem texto não há resultado", () => {
    expect(searchServices(services, "   ")).toEqual([]);
  });
});

describe("os selos da linha", () => {
  const badges = (patch: Partial<ProviderDto>, local = false) =>
    rowBadges(serviceList([provider("anthropic", "Anthropic", patch)], local ? ["anthropic"] : [])[0]!).map((badge) => badge.text);

  test("cada serviço mostra o programa local dele: Claude, OpenCode ou Codex", () => {
    const local = (id: string, name: string) => rowBadges(serviceList([provider(id, name)], [id])[0]!).map((badge) => badge.text);
    expect(local("anthropic", "Anthropic")).toEqual(["Claude (local)"]);
    expect(local("opencode", "OpenCode Zen")).toEqual(["OpenCode (local)"]);
    expect(local("openai", "OpenAI")).toEqual(["Codex (local)"]);
    expect(serviceList([provider("openai", "OpenAI")], ["openai"])[0]).toMatchObject({ local: true, connected: true });
  });

  test("mostram os quatro últimos caracteres da chave aceita, o Claude local e a recusa", () => {
    expect(badges({ current: key() })).toEqual(["4f2a"]);
    expect(badges({ current: key({ lastFour: null }) })).toEqual(["Chave salva"]);
    expect(badges({ current: key() }, true)).toEqual(["4f2a", "Claude (local)"]);
    expect(badges({ current: key({ status: "rejected" }) })).toEqual(["Chave recusada"]);
    expect(badges({ candidate: key({ status: "rejected" }) })).toEqual(["Chave recusada"]);
    // A chave em uso continua valendo: a nova recusada se diz no formulário, não na linha.
    expect(badges({ current: key(), candidate: key({ status: "rejected", lastFour: "9999" }) })).toEqual(["4f2a"]);
  });

  test("sem chave dizem como ligar, e o que a chave nova espera", () => {
    expect(badges({})).toEqual(["Chave de API"]);
    expect(badges({ candidate: key({ status: "checking", checkedAt: null }) })).toEqual(["Conferindo a chave..."]);
    expect(badges({ candidate: key({ status: "checking", checkFailed: true, checkedAt: null }) })).toEqual(["Sem resposta do serviço"]);
  });

  test("o plano do OpenCode tem o selo próprio", () => {
    const service = serviceList([provider("opencode-go", "OpenCode Go", { current: key() })], [])[0]!;
    expect(rowBadges(service).map((badge) => badge.text)).toEqual(["Plano Go"]);
  });
});

describe("o que cada forma de ligar diz", () => {
  const status = (patch: Partial<ProviderDto>) => wayStatus("key", provider("groq", "Groq", patch));

  test("vazia, ligada e recusada", () => {
    expect(status({})).toEqual({ text: "Você paga pelo uso", alert: false });
    expect(wayStatus("plan", provider("opencode-go", "OpenCode Go"))).toEqual({ text: "Cole a chave da assinatura", alert: false });
    expect(status({ current: key() })).toEqual({ text: "Termina em 4f2a", alert: false });
    expect(wayStatus("plan", provider("opencode-go", "OpenCode Go", { current: key() }))).toEqual({ text: "Chave termina em 4f2a", alert: false });
    expect(status({ current: key({ status: "rejected" }) })).toEqual({ text: "Recusada pelo serviço. Cole outra.", alert: true });
    expect(status({ candidate: key({ status: "rejected" }) })).toEqual({ text: "Recusada pelo serviço. Cole outra.", alert: true });
  });

  test("conferindo, sem resposta e a troca que ainda não valeu", () => {
    const checking = key({ status: "checking", checkedAt: null });
    expect(status({ candidate: checking })).toEqual({ text: "Conferindo a chave...", alert: false });
    expect(status({ candidate: { ...checking, checkFailed: true } })).toEqual({ text: "O serviço não respondeu. Cole a chave de novo.", alert: true });
    expect(status({ current: key(), candidate: checking })).toEqual({ text: "Termina em 4f2a. Conferindo a chave nova...", alert: false });
    expect(status({ current: key(), candidate: key({ status: "rejected" }) }))
      .toEqual({ text: "A chave nova foi recusada. A anterior continua valendo.", alert: true });
    expect(status({ current: key(), candidate: { ...checking, checkFailed: true } }))
      .toEqual({ text: "O serviço não respondeu à chave nova. A anterior continua valendo.", alert: true });
  });
});

describe("o modelo em uso", () => {
  const providers = [provider("anthropic", "Anthropic"), provider("groq", "Groq", { models: [{ id: "s", name: "Sem esforço", efforts: [] }] })];
  const chosen = (status: DefaultModelDto["status"], patch: Partial<NonNullable<DefaultModelDto["default"]>> = {}): DefaultModelDto => ({
    default: { provider: "anthropic", model: "m", effort: "medium", ...patch }, status,
  });
  const limited = (remaining: number) => ({ status: "limited", model: "g", used: 20 - remaining, limit: 20, remaining }) as const;

  test("diz o nome, por onde e o esforço", () => {
    expect(currentModel(chosen("ready"), providers, limited(17))).toEqual({ kind: "model", name: "Modelo M", note: "Pela Anthropic, esforço médio" });
    expect(currentModel(chosen("ready", { provider: "groq", model: "s" }), providers, null)).toEqual({ kind: "model", name: "Sem esforço", note: "Pela Groq" });
  });

  test("sem padrão, com pedidos grátis, é o modelo grátis; acabados, o aviso; sem uso grátis, nada", () => {
    const unset: DefaultModelDto = { default: null, status: "unset" };
    expect(currentModel(unset, providers, limited(3))).toEqual({ kind: "model", name: "Modelo grátis", note: "Pelo app" });
    expect(currentModel(unset, providers, { status: "unlimited", model: "g" })).toEqual({ kind: "model", name: "Modelo grátis", note: "Pelo app" });
    expect(currentModel(unset, providers, limited(0)))
      .toEqual({ kind: "warning", title: "Os seus 20 pedidos grátis acabaram", text: "Ligue um serviço abaixo para continuar." });
    expect(currentModel(unset, providers, { status: "off" })).toBeNull();
    expect(currentModel(unset, providers, null)).toBeNull();
  });

  test("o nome do modelo é o do seletor, e não o que o provedor publica", () => {
    const companies = [{
      id: "anthropic", name: "Anthropic",
      models: [{ id: "anthropic/m", name: "M", connections: [{ provider: "anthropic", name: "Anthropic", model: "m", efforts: [], fast: false, ultracode: false }] }],
    }];
    expect(currentModel(chosen("ready"), providers, null, companies)).toMatchObject({ kind: "model", name: "M" });
    expect(currentModel(chosen("missing_key"), providers, null, companies)).toMatchObject({ title: "M está sem chave" });
  });

  test("um padrão que não dá para usar avisa, mesmo com pedidos grátis", () => {
    expect(currentModel(chosen("missing_key"), providers, limited(3)))
      .toEqual({ kind: "warning", title: "Modelo M está sem chave", text: "Ligue de novo a chave da Anthropic ou troque o modelo." });
    expect(currentModel(chosen("retired", { model: "velho" }), providers, null))
      .toEqual({ kind: "warning", title: "velho não está mais disponível", text: "Troque o modelo." });
  });
});

test("as novidades entre duas leituras: a chave aceita liga o serviço, a recusada e a sem resposta avisam", () => {
  const before = serviceList([provider("groq", "Groq", { candidate: key({ status: "checking", checkedAt: null }) })], []);
  const after = (patch: Partial<ProviderDto>) => serviceNews(before, serviceList([provider("groq", "Groq", patch)], []));
  expect(after({ current: key() })).toEqual(["Groq ligada."]);
  expect(after({ candidate: key({ status: "rejected" }) })).toEqual(["Groq: chave recusada."]);
  expect(after({ candidate: key({ status: "checking", checkFailed: true, checkedAt: null }) })).toEqual(["Groq: o serviço não respondeu."]);
  expect(after({ candidate: key({ status: "checking", checkedAt: null }) })).toEqual([]);
});

test("o resumo dos agentes diz o primeiro e quantos mais", () => {
  const agent = (name: string, kind: PersonAgentDto["kind"] = "receiver") => ({ name, kind }) as PersonAgentDto;
  expect(agentsSummary([])).toBe("Só o roteador");
  expect(agentsSummary([agent("Programador")])).toBe("Programador");
  expect(agentsSummary([agent("Verificador", "checker"), agent("Programador"), agent("Subagente", "helper")])).toBe("Programador e mais 2");
  expect(agentsSummary([agent("Verificador", "checker")])).toBe("Verificador");
});

describe("a linha Modelos no computador", () => {
  const NOW = new Date("2026-12-24T12:00:00.000Z");
  const groupsOf = (...models: ReturnType<typeof machineModelFixture>[]) => computerGroups([machineFixture({ models })], NOW);
  const withComputer = (groups = groupsOf(), machines = groups.length) => serviceList(PUBLISHED, [], { groups, machines });

  test("é o último serviço, e só entra quando a tela a pede", () => {
    expect(names(withComputer()).at(-1)).toBe("Modelos no computador");
    expect(names(serviceList(PUBLISHED, []))).not.toContain("Modelos no computador");
  });

  test("fica em Ligados com um modelo pronto num computador ligado; sem isso, em Para ligar", () => {
    const computer = (groups: ReturnType<typeof groupsOf>) => withComputer(groups).at(-1)!;
    expect(computer([]).connected).toBe(false);
    expect(computer(groupsOf(machineModelFixture())).connected).toBe(false);
    expect(computer(groupsOf(machineModelFixture({ state: "downloading", downloadedBytes: 5 }))).connected).toBe(false);
    expect(computer(groupsOf(machineModelFixture({ state: "ready" }))).connected).toBe(true);
  });

  test("os selos mostram o modelo pronto ou convidam a baixar; esgotado, a instalar o app", () => {
    const badges = (groups: ReturnType<typeof groupsOf>, spent = false) => rowBadges(withComputer(groups).at(-1)!, spent).map((badge) => badge.text);
    expect(badges(groupsOf(machineModelFixture({ state: "ready" })))).toEqual(["Bonsai 2 9B"]);
    expect(badges([])).toEqual(["Baixe e rode no seu computador"]);
    expect(badges([], true)).toEqual(["Com o app no computador"]);
  });

  test("a busca acha pelo nome da linha, por 'local' e 'baixar' e pelo nome de cada modelo", () => {
    const services = withComputer(groupsOf(machineModelFixture(), machineModelFixture({ id: "g", name: "Gemma 4 E4B" })));
    for (const query of ["modelos", "comp", "local", "baixar", "bonsai", "gemma 4", "e4b"]) {
      expect(names(searchServices(services, query))).toContain("Modelos no computador");
    }
    expect(names(searchServices(services, "qwen"))).not.toContain("Modelos no computador");
  });

  test("esgotado o grátis, ela é a quarta sugestão, depois da Anthropic, OpenAI e OpenRouter", () => {
    const spent = offeredServices(withComputer(), true);
    expect(names(spent.all).slice(0, 4)).toEqual(["Anthropic", "OpenAI", "OpenRouter", "Modelos no computador"]);
    expect(spent.shown).toBe(4);
    expect(names(offeredServices(withComputer(), false).all).slice(0, 3)).toEqual(["OpenAI", "xAI", "Google"]);
  });
});
