/**
 * Os modelos sugeridos (ADR 0091, 0093 e 0100): UM arquivo de dados, `local-models.json`, que o app Candeia e o programa dos modelos
 * embutem na compilacao e que a API le para devolver, no `GET /api/ai/machines`, o que o web mostra antes de existir um computador e,
 * no pedido de baixar, o que o computador baixa. O TypeScript nao nomeia modelo (`test/arquitetura/modelo-fixo`): so le o arquivo.
 *
 * Subcaminho proprio (`@repo/contracts/local-models`) e nao a raiz: o web e o Android so recebem a lista que a API entrega, e o
 * arquivo (com repositorio, revisao e sha256) nunca entra no pacote deles.
 */
import { z } from "zod";
import catalog from "./local-models.json";
import {
  MACHINE_MODEL_ID_PATTERN, type MachineCatalogModelDto, type MachineModelSpec, MAX_MACHINE_MODEL_BYTES, MAX_MACHINE_MODELS, recommendedRamGb,
} from "./machines";

/** Uma entrada do catalogo: tudo o que o app precisa para baixar o arquivo certo, conferi-lo e saber a quem ele pertence. */
export const localModelEntrySchema = z.strictObject({
  id: z.string().regex(MACHINE_MODEL_ID_PATTERN),
  /** O nome que a pessoa le ("Bonsai 2 9B") e que o relato do turno leva como `model`. */
  name: z.string().min(1).max(60),
  company: z.string().min(1).max(40),
  /** O id de empresa do seletor (a marca). */
  companyId: z.string().regex(MACHINE_MODEL_ID_PATTERN),
  /** Uma frase, em portugues, sobre para que o modelo serve: a lista a mostra embaixo do nome. */
  description: z.string().min(1).max(90),
  /** Quem publicou este arquivo no Hugging Face quando nao e a empresa que fez o modelo. */
  publisher: z.string().min(1).max(40).nullable(),
  /** `dono/nome` no Hugging Face e o commit lido (o hash inteiro: o download e DESSA revisao, nunca de "main"). */
  repository: z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  file: z.string().regex(/^[A-Za-z0-9._-]+\.gguf$/),
  bytes: z.number().int().min(1).max(MAX_MACHINE_MODEL_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Id SPDX da licenca do cartao do modelo. */
  license: z.string().min(1).max(40),
  /** O `llama-server` mais antigo que o cartao deste modelo diz servi-lo; 0 quando o cartao nao diz (vale so o piso do app). */
  minServerBuild: z.number().int().min(0),
});
export type LocalModelEntry = z.infer<typeof localModelEntrySchema>;

const fileSchema = z.strictObject({ version: z.literal(1), models: z.array(localModelEntrySchema).min(1).max(MAX_MACHINE_MODELS) });

/** Os modelos do catalogo, na ordem em que as telas os listam. Lido e conferido uma vez, ao carregar. */
export const LOCAL_MODEL_CATALOG: readonly LocalModelEntry[] = fileSchema.parse(catalog).models;

/** O catalogo como a API o entrega: o que a tela mostra, nada para baixar. */
export function localModelCatalogItems(): MachineCatalogModelDto[] {
  return LOCAL_MODEL_CATALOG.map(({ id, name, company, companyId, description, bytes }) => ({
    id, name, company, companyId, description, bytes, ramGb: recommendedRamGb(bytes),
  }));
}

const byId = new Map(LOCAL_MODEL_CATALOG.map((model) => [model.id, model]));

/** A descricao de um modelo sugerido; `null` para um modelo de fora da lista. */
export const localModelDescription = (id: string): string | null => byId.get(id)?.description ?? null;

/** O que o computador precisa para baixar um modelo sugerido; `null` quando o id nao e da lista. */
export function localModelSpec(id: string): MachineModelSpec | null {
  const model = byId.get(id);
  if (!model) return null;
  const { name, company, companyId, bytes, sha256, repository, revision, file } = model;
  return { id, name, company, companyId, bytes, sha256, source: { kind: "huggingface", repository, revision, file } };
}
