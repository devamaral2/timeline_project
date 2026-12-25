import type { MachineDto, MachineModelDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { machineFixture, machineModelFixture } from "@/test/fake-api/machines";
import {
  computerBadges, computerGroups, computerNote, computerPickerGroup, favoriteComputerRows, formatGb, modelsSearchWords, narrowToQuery, searchCount,
} from "./models";

const NOW = new Date("2026-12-24T12:00:00.000Z");
const seen = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const model = (patch: Partial<MachineModelDto> = {}) => machineModelFixture(patch);
const desk = (models: MachineModelDto[], patch: Partial<MachineDto> = {}) => machineFixture({ models, ...patch });
const laptop = (models: MachineModelDto[], patch: Partial<MachineDto> = {}) =>
  machineFixture({ id: "00000000-0000-4000-8000-000000000002", name: "notebook", models, ...patch });
const only = (machines: MachineDto[]) => {
  const [group, ...none] = computerGroups(machines, NOW);
  expect(none).toEqual([]);
  return group!;
};

describe("o tamanho", () => {
  test("em gigabytes, com vírgula e uma casa", () => {
    expect(formatGb(2_600_000_000)).toBe("2,6");
    expect(formatGb(12_100_000_000)).toBe("12,1");
    expect(formatGb(960_000_000)).toBe("1,0");
    expect(formatGb(1_300_000_000)).toBe("1,3");
  });
});

describe("cada modelo no computador", () => {
  test("a baixar e cabe: tamanho, se roda bem ou fica lento, e o botão Baixar", () => {
    const [good, slow] = only([desk([model(), model({ id: "grande", name: "gpt-oss-20b", fit: "slow", bytes: 12_100_000_000 })])]).models;
    expect(good).toMatchObject({ status: "2,6 GB, roda bem", state: "available", action: { kind: "download", label: "Baixar o Bonsai 2 9B, 2,6 GB" }, percent: null, pending: null, failure: null });
    expect(slow).toMatchObject({ status: "12,1 GB, fica lento", action: { kind: "download", label: "Baixar o gpt-oss-20b, 12,1 GB" } });
  });

  test("não cabe: o tamanho e o aviso, sem botão", () => {
    expect(only([desk([model({ fit: "no" })])]).models[0]).toMatchObject({ status: "2,6 GB, não cabe", action: null });
  });

  test("baixando: quanto já veio, a porcentagem e o botão de parar", () => {
    const row = only([desk([model({ state: "downloading", downloadedBytes: 1_300_000_000 })])]).models[0];
    expect(row).toMatchObject({ status: "Baixando 1,3 de 2,6 GB, 50%", percent: 50, action: { kind: "stop", label: "Parar de baixar o Bonsai 2 9B" } });
  });

  test("a porcentagem só chega a 100 quando o modelo fica pronto", () => {
    expect(only([desk([model({ state: "downloading", downloadedBytes: 2_599_999_999 })])]).models[0]?.percent).toBe(99);
    expect(only([desk([model({ state: "downloading", downloadedBytes: 0 })])]).models[0]?.percent).toBe(0);
  });

  test("pronto: o tamanho e 'pronto', sem botão: não há como escolher o modelo no web", () => {
    expect(only([desk([model({ state: "ready" })])]).models[0]).toMatchObject({ status: "2,6 GB, pronto", ready: true, action: null, percent: null });
  });

  test("pedido de baixar enviado: diz que foi enviado, e o botão passa a cancelar o pedido", () => {
    const request = { id: 3, action: "download" as const, requestedAt: seen(0) };
    const row = only([desk([model({ request })])]).models[0];
    expect(row?.pending).toBe("Pedido enviado. O computador o lê em até 1 minuto.");
    expect(row?.action).toEqual({ kind: "stop", label: "Cancelar o pedido de baixar o Bonsai 2 9B", text: "Cancelar" });
  });

  test("pedido a um computador desligado: vale por 24 h e o computador o lê quando ligar", () => {
    const request = { id: 3, action: "download" as const, requestedAt: seen(0) };
    const group = only([desk([model({ request })], { online: false, lastSeenAt: seen(130) })]);
    expect(group.models[0]?.pending).toBe("Pedido enviado. O computador está desligado: ele o lê quando ligar, e o pedido vale por 24 horas.");
  });

  test("pedido de parar enviado: avisa e não deixa pedir de novo até o computador responder", () => {
    const request = { id: 4, action: "stop" as const, requestedAt: seen(0) };
    const row = only([desk([model({ state: "downloading", downloadedBytes: 100, request })])]).models[0];
    expect(row?.pending).toBe("Pedido para parar enviado. O computador o lê em até 1 minuto.");
    expect(row?.action).toBeNull();
  });

  test("pedido cancelado antes de o computador o ler: dá para pedir de novo já", () => {
    const request = { id: 4, action: "stop" as const, requestedAt: seen(0) };
    expect(only([desk([model({ request })])]).models[0]?.action).toMatchObject({ kind: "download", text: "Baixar" });
  });

  test("falha do último pedido: o motivo e o que fazer, e a pessoa pode pedir de novo", () => {
    const failed = (failure: MachineModelDto["failure"], patch: Partial<MachineModelDto> = {}) => only([desk([model({ failure, ...patch })])]).models[0];
    expect(failed("no_space")?.failure).toBe("Sem espaço no disco do computador. Libere espaço nele e peça de novo.");
    expect(failed("needs_program")?.failure).toBe(
      "Falta o programa que roda o modelo, e instalá-lo pede o seu ok no computador. Abra o app lá, baixe o modelo e aprove a instalação.",
    );
    expect(failed("failed")?.failure).toBe("O download falhou. Confira a internet do computador e peça de novo.");
    expect(failed("no_space")?.action).toMatchObject({ kind: "download" });
    expect(failed("does_not_fit", { fit: "no" })).toMatchObject({ failure: "Este modelo não cabe neste computador.", action: null });
    expect(failed(null)?.failure).toBeNull();
  });
});

describe("os computadores", () => {
  test("cada computador com modelos é um grupo, ligado ou desligado com 'visto há'; sem modelos, não é grupo", () => {
    const groups = computerGroups([desk([model()]), laptop([model()], { online: false, lastSeenAt: seen(130) }), machineFixture({ id: "00000000-0000-4000-8000-000000000003", name: "vazio" })], NOW);
    expect(groups.map(({ machineName, online, status }) => ({ machineName, online, status }))).toEqual([
      { machineName: "mesa-linux", online: true, status: "ligado" },
      { machineName: "notebook", online: false, status: "desligado, visto há 2 h" },
    ]);
  });

  test("o computador desligado vai depois dos ligados, e o rótulo do botão diz de qual computador, quando há mais de um", () => {
    const groups = computerGroups([laptop([model()], { online: false, lastSeenAt: seen(130) }), desk([model()])], NOW);
    expect(groups.map((group) => group.machineName)).toEqual(["mesa-linux", "notebook"]);
    expect(groups[0]?.models[0]?.action?.label).toBe("Baixar o Bonsai 2 9B, 2,6 GB, no mesa-linux");
    expect(only([desk([model()])]).models[0]?.action?.label).toBe("Baixar o Bonsai 2 9B, 2,6 GB");
  });
});

describe("a linha 'Modelos no computador'", () => {
  test("sem computador diz como instalar o app", () => {
    expect(computerNote([], 0)).toBe("Instale o app no seu computador e entre com a mesma conta. Depois, escolha aqui o que baixar.");
    expect(computerBadges([]).map((badge) => badge.text)).toEqual(["Baixe e rode no seu computador"]);
  });

  test("com o app aberto mas sem modelos informados, a nota pede para abrir e atualizar o app", () => {
    expect(computerNote([], 1)).toBe("O app do computador ainda não informou os modelos. Abra o app e atualize-o, se for preciso.");
  });

  test("com computador, a nota diz onde rodam e que não cobram por pedido", () => {
    expect(computerNote(computerGroups([desk([model()])], NOW), 1)).toBe("Rodam no mesa-linux e não cobram por pedido.");
    expect(computerNote(computerGroups([desk([model()]), laptop([model()])], NOW), 2)).toBe("Rodam nos seus computadores e não cobram por pedido.");
  });

  test("os selos: o modelo pronto (ou quantos), e a porcentagem de quem baixa", () => {
    const text = (machines: MachineDto[]) => computerBadges(computerGroups(machines, NOW)).map((badge) => badge.text);
    expect(text([desk([model({ state: "ready" }), model({ id: "b", name: "Gemma 4 E4B" })])])).toEqual(["Bonsai 2 9B"]);
    expect(text([desk([model({ state: "ready" }), model({ id: "b", name: "Gemma 4 E4B", state: "ready" })])])).toEqual(["2 prontos"]);
    expect(text([desk([model({ state: "ready" }), model({ id: "b", name: "Gemma 4 E4B", state: "downloading", downloadedBytes: 1_300_000_000 })])])).toEqual(["Bonsai 2 9B", "Baixando 50%"]);
    expect(text([desk([model({ state: "downloading", downloadedBytes: 260_000_000 })])])).toEqual(["Baixando 10%"]);
    expect(text([desk([model(), model({ id: "b", name: "Gemma 4 E4B" })])])).toEqual(["Baixe e rode no seu computador"]);
  });

  test("o mesmo modelo pronto em dois computadores conta uma vez, e o de um computador desligado não conta como ligado", () => {
    const text = (machines: MachineDto[]) => computerBadges(computerGroups(machines, NOW)).map((badge) => badge.text);
    expect(text([desk([model({ state: "ready" })]), laptop([model({ state: "ready" })])])).toEqual(["Bonsai 2 9B"]);
    expect(text([desk([model({ state: "ready" })], { online: false, lastSeenAt: seen(130) })])).toEqual(["Computador desligado"]);
  });
});

describe("a busca acha os modelos", () => {
  const groups = computerGroups([desk([model(), model({ id: "g", name: "Gemma 4 E4B", company: "Google", companyId: "google" })])], NOW);

  test("as palavras da linha: 'local baixar' e o nome de cada modelo", () => {
    expect(modelsSearchWords(groups)).toEqual("local baixar Bonsai 2 9B Gemma 4 E4B");
  });

  test("buscando o nome de um modelo, a linha lista só os que casam; se nenhum nome casa, todos", () => {
    expect(narrowToQuery(groups, "gemma").flatMap((group) => group.models.map((entry) => entry.name))).toEqual(["Gemma 4 E4B"]);
    expect(narrowToQuery(groups, "gemma 4").flatMap((group) => group.models.map((entry) => entry.name))).toEqual(["Gemma 4 E4B"]);
    expect(narrowToQuery(groups, "baixar").flatMap((group) => group.models.map((entry) => entry.name))).toEqual(["Bonsai 2 9B", "Gemma 4 E4B"]);
    expect(narrowToQuery(groups, "modelos").flatMap((group) => group.models.map((entry) => entry.name))).toEqual(["Bonsai 2 9B", "Gemma 4 E4B"]);
  });

  test("a contagem soma os modelos que casaram, não a linha", () => {
    expect(searchCount(groups, "gemma")).toBe(1);
    expect(searchCount(groups, "bonsai")).toBe(1);
    expect(searchCount(groups, "baixar")).toBe(2);
  });
});

describe("o grupo 'No seu computador' do seletor", () => {
  test("lista os modelos instalados e os que dá para instalar, com o tamanho, e quem os fez", () => {
    const group = computerPickerGroup([desk([model({ state: "ready" }), model({ id: "b", name: "Gemma 4 E4B", company: "Google", companyId: "google" })])], []);
    expect(group?.title).toBe("No seu computador");
    expect(group?.rows).toEqual([
      {
        key: "00000000-0000-4000-8000-000000000001|bonsai-2-9b", machineId: "00000000-0000-4000-8000-000000000001", modelId: "bonsai-2-9b",
        name: "Bonsai 2 9B", companyId: "prismml", detail: "2,6 GB", selectable: false, favoriteId: null, reason: null,
      },
      expect.objectContaining({ name: "Gemma 4 E4B", detail: expect.stringMatching(/ GB, para baixar$/), selectable: false, reason: null }),
    ]);
    expect(group?.explanation).toContain("se baixam em Provedores");
    // Fora da conversa (o modelo padrão, os agentes) o grupo só se lê, e diz onde se escolhe.
    expect(group?.explanation).toContain("Escolha estes modelos na conversa");
  });

  test("na conversa o modelo de um computador ligado se escolhe e o de um desligado diz por que não", () => {
    const group = computerPickerGroup([desk([model({ state: "ready" })]), laptop([model({ state: "ready" })], { online: false })], [], true);
    expect(group?.explanation).toContain("a mensagem vai até ele");
    expect(group?.rows.map((row) => [row.machineId, row.selectable, row.reason])).toEqual([
      [desk([]).id, true, null],
      [laptop([]).id, false, "Desligado: abra o app Candeia nele para usar este modelo."],
    ]);
  });

  test("na conversa os instalados vão aos favoritos, também os de um computador desligado, na ordem em que foram guardados", () => {
    const group = computerPickerGroup([desk([model({ state: "ready" }), model({ id: "b" })]), laptop([model({ state: "ready" })], { online: false })], [], true);
    const [here, there, missing] = group?.rows ?? [];
    expect([here?.favoriteId, there?.favoriteId, missing?.favoriteId]).toEqual([`computer|${here?.key}`, `computer|${there?.key}`, null]);
    const saved = [`computer|${there?.key}`, "openai/gpt-6", `computer|${here?.key}`, `computer|${missing?.key}`];
    expect(favoriteComputerRows(group, saved)).toEqual([there, here]);
    expect(favoriteComputerRows(null, saved)).toEqual([]);
  });

  test("com mais de um computador, a linha diz qual; computador desligado também", () => {
    const group = computerPickerGroup([desk([model({ state: "ready" })]), laptop([model({ state: "ready" })], { online: false })], []);
    expect(group?.rows.map((row) => row.detail)).toEqual(["2,6 GB, no mesa-linux", "2,6 GB, no notebook, desligado"]);
  });

  test("os instalados vêm primeiro, o que baixa diz quanto, e o que não cabe fica de fora", () => {
    const group = computerPickerGroup([desk([
      model({ id: "a" }), model({ id: "b", fit: "no" }), model({ id: "c", state: "downloading", downloadedBytes: 1 }), model({ id: "d", state: "ready" }),
    ])], [], true);
    expect(group?.rows.map((row) => [row.modelId, row.detail, row.selectable])).toEqual([
      ["d", "2,6 GB", true], ["c", "2,6 GB, baixando, 0%", false], ["a", "2,6 GB, para baixar", false],
    ]);
  });

  test("sem computador com modelos, mostra o catálogo e manda instalar o app; sem nada, não há aba", () => {
    const catalog = [{ id: "bonsai-2-4b", name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520 }];
    const group = computerPickerGroup([desk([])], catalog, true);
    expect(group?.rows).toEqual([expect.objectContaining({ key: "|bonsai-2-4b", machineId: "", detail: "1,2 GB, para baixar", selectable: false })]);
    expect(group?.explanation).toContain("Instale o app Candeia");
    expect(computerPickerGroup([], [])).toBeNull();
    expect(computerPickerGroup([desk([model({ fit: "no" })])], catalog)).toBeNull();
  });
});
