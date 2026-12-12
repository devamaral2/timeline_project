import { describe, expect, test, vi } from "vitest";
import { createPlaceResolver, type FoundPlace, namesPlace, pickPlace, photonPlaceSearch, toFoundPlace } from "./places";

const place = (label: string): FoundPlace => ({ name: label.split(",")[0] ?? label, address: "", label });

const SANTO_AGOSTINHO = place("Hospital Mater Dei Santo Agostinho, Rua Gonçalves Dias 3155, Belo Horizonte");
const FEIRA = place("Hospital Mater Dei, Avenida João Durval Carneiro, Feira de Santana, Bahia");
const PADARIA = place("Padaria Mater, Rua Um, Contagem");

describe("o local achado e o que a pessoa disse", () => {
  test("toda palavra dita aparece no local, sem depender de acento, caixa ou preposicao", () => {
    expect(namesPlace("clínica da saúde emocional", place("Clinica Saude Emocional, Rua Um, Contagem"))).toBe(true);
  });

  test("um local que so parece com o que foi dito nao serve", () => {
    expect(namesPlace("clinica saude emocional", place("Clínica Saúde VR, Rua Oito de Dezembro 32, Matozinhos"))).toBe(false);
    expect(namesPlace("de da", place("Rua da Bahia"))).toBe(false);
  });

  test("o primeiro local do mapa que e o que a pessoa disse", () => {
    expect(pickPlace("hospital mater dei", [PADARIA, FEIRA, SANTO_AGOSTINHO])).toBe(FEIRA);
    expect(pickPlace("clinica saude emocional", [place("Clínica Saúde VR, Matozinhos")])).toBeUndefined();
  });
});

describe("createPlaceResolver", () => {
  test("procura o texto dito no mapa e devolve o endereco do lugar que existe", async () => {
    const search = vi.fn().mockResolvedValue([PADARIA, SANTO_AGOSTINHO]);

    const location = await createPlaceResolver({ search }).resolve("  Hospital Mater Dei ");

    expect(search).toHaveBeenCalledWith("Hospital Mater Dei", 8);
    expect(location).toBe(SANTO_AGOSTINHO.label);
  });

  test("sem lugar que bata, com o mapa fora do ar ou com texto curto demais, fica o que a pessoa disse", async () => {
    const unknown = createPlaceResolver({ search: vi.fn().mockResolvedValue([place("Clínica Saúde VR, Matozinhos")]) });
    expect(await unknown.resolve("clínica saúde emocional")).toBe("clínica saúde emocional");

    const down = createPlaceResolver({ search: vi.fn().mockRejectedValue(new Error("down")) });
    expect(await down.resolve("clínica saúde emocional")).toBe("clínica saúde emocional");

    const search = vi.fn();
    expect(await createPlaceResolver({ search }).resolve("bh")).toBe("bh");
    expect(search).not.toHaveBeenCalled();
  });
});

describe("photonPlaceSearch", () => {
  const feature = (properties: Record<string, string>) => ({ properties });

  test("traduz o que o Photon devolve em locais, sem repetir o mesmo rotulo", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          features: [
            feature({ name: "Clinica Saude", street: "Rua Um", housenumber: "10", city: "Belo Horizonte", state: "Minas Gerais", country: "Brasil" }),
            feature({ name: "Clinica Saude", street: "Rua Um", housenumber: "10", city: "Belo Horizonte", state: "Minas Gerais", country: "Brasil" }),
            { properties: {} },
          ],
        }),
      ),
    );

    const found = await photonPlaceSearch("https://mapa.local/api/", fetchImpl)("clinica", 5);

    expect(found).toEqual([
      {
        name: "Clinica Saude",
        address: "Rua Um 10, Belo Horizonte, Minas Gerais, Brasil",
        label: "Clinica Saude, Rua Um 10, Belo Horizonte, Minas Gerais, Brasil",
      },
    ]);
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe("https://mapa.local/api/");
    expect(url.searchParams.get("q")).toBe("clinica");
    expect(url.searchParams.get("limit")).toBe("5");
  });

  test("o mapa fora do ar ou com resposta ruim devolve nada, em vez de quebrar a execucao", async () => {
    expect(await photonPlaceSearch("https://mapa.local/", vi.fn().mockRejectedValue(new Error("rede")))("x", 1)).toEqual([]);
    expect(await photonPlaceSearch("https://mapa.local/", vi.fn().mockResolvedValue(new Response("", { status: 500 })))("x", 1)).toEqual([]);
  });

  test("toFoundPlace ignora o que nao tem nome nem rua", () => {
    expect(toFoundPlace({ properties: { city: "BH" } })).toBeUndefined();
  });
});
