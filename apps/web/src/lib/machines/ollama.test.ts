import type { MachineModelDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { machineFixture, machineModelFixture } from "@/test/fake-api/machines";
import { computerGroups } from "./models";
import { formatCount, ollamaDetail, ollamaVersions } from "./ollama";

const NOW = new Date("2026-12-24T12:00:00.000Z");

test("a contagem de downloads é curta", () => {
  expect([32_042_829, 1_200_000, 2_000_000, 35_400, 912, 0].map(formatCount)).toEqual(["32 mi", "1,2 mi", "2 mi", "35 mil", "912", "0"]);
});

test("a família diz as versões e os downloads, e nada quando o Ollama não diz", () => {
  const model = { name: "qwen3", description: null, sizes: ["4b", "8b"], capabilities: [], downloads: 1_200_000 };
  expect(ollamaDetail(model)).toBe("Versões 4b, 8b. 1,2 mi downloads");
  expect(ollamaDetail({ ...model, sizes: [] })).toBe("1,2 mi downloads");
  expect(ollamaDetail({ ...model, sizes: [], downloads: null })).toBeNull();
});

test("cada versão diz o disco, a RAM e, no lugar do botão, o que ela já é no computador escolhido", () => {
  const tags = ["pronto", "baixando", "pedido", "parado", "novo"].map((tag) => ({ tag, id: `ollama~qwen3~${tag}`, bytes: 5_200_000_000, ramGb: 12 }));
  const model = (tag: string, patch: Partial<MachineModelDto> = {}) => machineModelFixture({ id: `ollama~qwen3~${tag}`, name: `qwen3 ${tag}`, bytes: 5_200_000_000, ...patch });
  const [target] = computerGroups([machineFixture({ models: [
    model("pronto", { state: "ready" }), model("baixando", { state: "downloading", downloadedBytes: 2_600_000_000 }),
    model("pedido", { fit: null, request: { id: 1, action: "download", requestedAt: NOW.toISOString() } }), model("parado"),
  ] })], NOW);

  const versions = ollamaVersions({ name: "qwen3", tags }, target);
  expect(versions.map((version) => version.known)).toEqual([
    "Pronto para usar na conversa", "Baixando 2,6 de 5,2 GB, 50%", "Pedido enviado. O computador o lê em até 1 minuto.", null, null,
  ]);
  expect(versions[4]).toMatchObject({ name: "qwen3 novo", needs: "5,2 GB no disco, 12 GB de RAM recomendados", label: "Baixar o qwen3 novo, 5,2 GB" });
  expect(ollamaVersions({ name: "qwen3", tags }, undefined).every((version) => version.known === null)).toBe(true);
});
