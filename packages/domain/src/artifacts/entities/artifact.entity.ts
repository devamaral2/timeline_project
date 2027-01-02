import type { CustomArtifactData } from "@repo/contracts";
import { isWorkoutSessionArtifact } from "@repo/contracts/artifact-types";
import type { DataOrigin } from "@repo/contracts/data-origin";
import { ArtifactId } from "../value-objects/artifact-id";
import type { ArtifactModel } from "../value-objects/artifact-model";
import { ArtifactValidationError } from "../errors/artifact.errors";
import { assertProvenanceText, originAfter, sameContent } from "../../provenance";
import type { CustomType } from "./custom-type.entity";
import { customValuesErrors } from "../types/custom-rules";
import { TagList } from "../../tasks/value-objects/tag-list";
import { isSavedContentType } from "../types/saved-content-data";
import {
  DEFAULT_ARTIFACT_TYPE,
  defaultArtifactTypeRegistry,
  isGlobalArtifactType,
  type ArtifactTypeRegistry,
} from "../types/artifact-type-registry";

export interface ArtifactCreateProps {
  id?: string;
  /** Ausente, o artefato e global: sem dono. So alimento e exercicio. */
  userId?: string;
  name?: string;
  /** Ausente vira texto livre (`text`). */
  type?: string;
  schemaVersion?: number;
  data: unknown;
  tags?: string[];
  /** Copia de outro artefato, feita para uma tarefa. */
  derived?: boolean;
  /** A IA que escreveu o conteudo; ausente no que uma pessoa fez. */
  model?: ArtifactModel;
  /**
   * O projeto do artefato (ADR 0028). Num artefato novo, `undefined` deixa a gravacao resolver (a tarefa em que ele
   * nasce, o pedido que o cria e, por fim, `diario`) e `null` pede o `diario`. O global nao tem.
   */
  projectId?: string | null;
  /**
   * A execucao de agente que criou o artefato: um id logico, de outro banco (`agents.db`), sem chave estrangeira.
   * Ausente no que uma pessoa ou o servidor criou.
   */
  createdByRunId?: string;
  /**
   * A chave com que o agente criou o artefato: gravar de novo com a mesma chave, do mesmo dono, devolve o que ja
   * existe. So o artefato com dono tem: a unicidade e por usuario.
   */
  idempotencyKey?: string;
  /** Quando a pessoa salvou o artefato para ver depois (ADR 0048). Ausente, ele nao esta em Salvos. */
  bookmarkedAt?: Date;
  /**
   * De onde veio o conteudo (ADR 0082). Ausente, `person`: quem grava declara a classe dele, e a gravacao fica com a menos
   * confiavel das duas.
   */
  origin?: DataOrigin;
  /** O tipo da pessoa de um artefato `custom` (ADR 0074): os campos e o layout dele. */
  customType?: CustomType;
}

export interface ArtifactRehydrateProps extends ArtifactCreateProps {
  name: string;
  type: string;
  schemaVersion: number;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ArtifactReviseChanges {
  name?: string;
  type?: string;
  schemaVersion?: number;
  data?: unknown;
  tags?: string[];
  /** Ausente nao muda; `null` devolve o artefato a `diario`. */
  projectId?: string | null;
}

interface ArtifactBuildProps {
  id: string;
  userId: string | undefined;
  name: string;
  type: string;
  schemaVersion: number;
  data: unknown;
  tags: string[];
  derived: boolean;
  model: ArtifactModel | undefined;
  projectId: string | null | undefined;
  createdByRunId: string | undefined;
  idempotencyKey: string | undefined;
  bookmarkedAt: Date | undefined;
  origin: DataOrigin;
  contentRewritten: boolean;
  customType: CustomType | undefined;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

/** O que o servidor escreve no alimento e o usuario nao edita. */
const SERVER_OWNED_FOOD_KEYS = ["generation", "nutritionSource"] as const;

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  for (const key of Object.getOwnPropertyNames(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}

/**
 * Um objeto que guarda conteudo e nao e um fluxo: nao tem status, horario nem
 * executor. `type` + `schemaVersion` dizem que forma o `data` tem. Ele nao sabe
 * onde aparece: quem registra que ele foi criado, alterado ou usado e um
 * tarefa, e ele pode nao aparecer em nenhum.
 */
export class Artifact {
  readonly id: string;
  readonly userId: string | undefined;
  readonly name: string;
  readonly type: string;
  readonly schemaVersion: number;
  readonly data: unknown;
  readonly tags: string[];
  readonly derived: boolean;
  readonly model: ArtifactModel | undefined;
  readonly projectId: string | null | undefined;
  /** A execucao de agente que criou o artefato; ausente nos demais. */
  readonly createdByRunId: string | undefined;
  /** A chave de idempotencia da criacao; ausente nos demais. */
  readonly idempotencyKey: string | undefined;
  /** Quando a pessoa o salvou em Salvos; ausente, ele nao esta la. Nao e edicao: nao muda a revisao nem `updatedAt`. */
  readonly bookmarkedAt: Date | undefined;
  /** De onde veio o conteudo (ADR 0082). */
  readonly origin: DataOrigin;
  /** Uma revisao ainda nao gravada escreveu o conteudo de novo: so assim a escrita da pessoa devolve a classe a `person`. */
  readonly contentRewritten: boolean;
  /** O tipo da pessoa; so no artefato `custom`. */
  readonly customType: CustomType | undefined;
  readonly revision: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;

  private readonly registry: ArtifactTypeRegistry;

  private constructor(props: ArtifactBuildProps, registry: ArtifactTypeRegistry) {
    this.id = props.id;
    this.userId = props.userId;
    this.name = props.name;
    this.type = props.type;
    this.schemaVersion = props.schemaVersion;
    this.data = props.data;
    this.tags = props.tags;
    this.derived = props.derived;
    this.model = props.model;
    this.projectId = props.projectId;
    this.createdByRunId = props.createdByRunId;
    this.idempotencyKey = props.idempotencyKey;
    this.bookmarkedAt = props.bookmarkedAt;
    this.origin = props.origin;
    this.contentRewritten = props.contentRewritten;
    this.customType = props.customType;
    this.revision = props.revision;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    this.registry = registry;
  }

  /** Sem dono: todos leem e ninguem edita pelo app. */
  get isGlobal(): boolean {
    return this.userId === undefined;
  }

  private static build(
    props: Omit<ArtifactBuildProps, "name"> & { name: string | undefined },
    registry: ArtifactTypeRegistry,
  ): Artifact {
    if (!Number.isInteger(props.revision) || props.revision < 1) {
      throw new ArtifactValidationError("Artifact revision must be an integer >= 1");
    }
    if (props.userId === undefined && !isGlobalArtifactType(props.type)) {
      throw new ArtifactValidationError("Only foods and workouts can be global artifacts");
    }
    assertProvenanceText("createdByRunId", props.createdByRunId, (message) => new ArtifactValidationError(message));
    assertProvenanceText("idempotencyKey", props.idempotencyKey, (message) => new ArtifactValidationError(message));
    if (props.idempotencyKey !== undefined && props.userId === undefined) {
      throw new ArtifactValidationError("A global artifact has no idempotency key: the key is unique per user");
    }
    const { schemaVersion, data } = registry.parse(props.type, props.data, props.schemaVersion);
    if (props.type === "custom" && props.customType?.id !== (data as CustomArtifactData).typeId) {
      throw new ArtifactValidationError("A custom artifact needs the type its data points to");
    }
    const name = props.name ?? deriveArtifactName(props.type, data);
    if (!name.trim()) throw new ArtifactValidationError("Artifact name cannot be empty");

    return new Artifact(
      {
        ...props,
        name,
        schemaVersion,
        data: deepFreeze(structuredClone(data)),
        tags: TagList.create(props.tags),
      },
      registry,
    );
  }

  static create(props: ArtifactCreateProps, registry: ArtifactTypeRegistry = defaultArtifactTypeRegistry): Artifact {
    assertCustomValues(props.customType, props.data);
    const now = new Date();
    return Artifact.build(
      {
        id: props.id ?? ArtifactId.create(),
        userId: props.userId,
        name: props.name,
        type: props.type ?? DEFAULT_ARTIFACT_TYPE,
        schemaVersion: props.schemaVersion ?? 1,
        data: props.data,
        tags: props.tags ?? [],
        derived: props.derived ?? false,
        model: props.model,
        projectId: props.projectId,
        createdByRunId: props.createdByRunId,
        idempotencyKey: props.idempotencyKey,
        bookmarkedAt: undefined,
        origin: props.origin ?? "person",
        contentRewritten: false,
        customType: props.customType,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      },
      registry,
    );
  }

  static rehydrate(
    props: ArtifactRehydrateProps,
    registry: ArtifactTypeRegistry = defaultArtifactTypeRegistry,
  ): Artifact {
    return Artifact.build(
      {
        id: props.id ?? ArtifactId.create(),
        userId: props.userId,
        name: props.name,
        type: props.type,
        schemaVersion: props.schemaVersion,
        data: props.data,
        tags: props.tags ?? [],
        derived: props.derived ?? false,
        model: props.model,
        projectId: props.projectId,
        createdByRunId: props.createdByRunId,
        idempotencyKey: props.idempotencyKey,
        bookmarkedAt: props.bookmarkedAt,
        origin: props.origin ?? "person",
        contentRewritten: false,
        customType: props.customType,
        revision: props.revision,
        createdAt: props.createdAt,
        updatedAt: props.updatedAt,
      },
      registry,
    );
  }

  /**
   * A copia que uma tarefa ganha de um alimento, com a quantidade comida. E um
   * artefato proprio da tarefa: editar o original depois nao muda o passado.
   */
  copyForTask(userId: string, quantity?: string): Artifact {
    if (this.type !== "food") throw new ArtifactValidationError("Only a food can be copied into a task");
    const { generation: _generation, ...data } = this.data as Record<string, unknown>;
    return Artifact.create(
      {
        userId,
        name: this.name,
        type: this.type,
        schemaVersion: this.schemaVersion,
        data: quantity?.trim() ? { ...data, quantity: quantity.trim() } : data,
        derived: true,
        origin: this.origin,
        ...(this.model ? { model: this.model } : {}),
      },
      this.registry,
    );
  }

  /**
   * Trocar o `type` sem mandar `data` nao faz sentido: o dado antigo seria
   * validado contra uma forma que nao e a dele.
   */
  revise(changes: ArtifactReviseChanges): Artifact {
    if (this.isGlobal) throw new ArtifactValidationError("A global artifact cannot be edited");
    if (
      this.type === "food" &&
      (this.data as { generation?: { status: string } }).generation?.status === "pending"
    ) {
      throw new ArtifactValidationError("A food whose nutrients are being calculated cannot be manually edited");
    }
    const typeChanged = changes.type !== undefined && changes.type !== this.type;
    if (typeChanged && changes.data === undefined) {
      throw new ArtifactValidationError("Changing the artifact type requires new data");
    }
    // O `save_workout` so procura entre os tipos de sessao do relogio (ADR 0035): fora deles, ele a duplicaria.
    if (isWorkoutSessionArtifact(this) && !isWorkoutSessionArtifact({ type: changes.type ?? this.type })) {
      throw new ArtifactValidationError("A watch workout cannot become another kind of artifact");
    }
    if ((this.type === "custom") !== ((changes.type ?? this.type) === "custom")) {
      throw new ArtifactValidationError("A custom artifact cannot become another kind, nor the other way around");
    }
    if (changes.data !== undefined) assertCustomValues(this.customType, changes.data);
    let data = changes.data !== undefined ? changes.data : this.data;
    if ((changes.type ?? this.type) === "food" && changes.data !== undefined) {
      const previous = this.type === "food" ? (this.data as Record<string, unknown>) : {};
      const incoming = (changes.data ?? {}) as Record<string, unknown>;
      for (const key of SERVER_OWNED_FOOD_KEYS) {
        if (incoming[key] !== undefined && JSON.stringify(incoming[key]) !== JSON.stringify(previous[key])) {
          throw new ArtifactValidationError("Food generation metadata is server-owned");
        }
      }
      data = { ...incoming, generation: previous.generation, nutritionSource: previous.nutritionSource };
    }
    // Quem reescreve so o texto (o editor, a IA, a entrega da transcricao) nao conhece os metadados: ausentes, eles ficam.
    if (changes.data !== undefined && isSavedContentType(changes.type ?? this.type)) {
      const { metadata } = this.data as { metadata?: unknown };
      const incoming = (changes.data ?? {}) as Record<string, unknown>;
      if (metadata !== undefined && incoming.metadata === undefined) data = { ...incoming, metadata };
    }
    return this.rebuild({ ...changes, data, typeChanged });
  }

  /**
   * O mesmo artefato salvo em Salvos (`at` e o instante, que ordena a lista) ou tirado de la (`null`). Nao e edicao:
   * a revisao e `updatedAt` ficam, e salvar de novo o que ja esta salvo nao muda o instante. O global nao se salva.
   */
  bookmarked(at: Date | null): Artifact {
    if (this.isGlobal) throw new ArtifactValidationError("A global artifact cannot be bookmarked");
    const bookmarkedAt = at === null ? undefined : (this.bookmarkedAt ?? at);
    return this.copy({ bookmarkedAt });
  }

  /** A execucao que criou o artefato (proveniencia): o mesmo artefato, com `createdByRunId`. So vale para o que ainda nao foi gravado. */
  createdBy(runId: string): Artifact {
    return this.copy({ createdByRunId: runId });
  }

  /**
   * O mesmo artefato assinado pela IA que escreveu o conteudo dele. Nao conta como outra edicao: vai na mesma
   * gravacao do conteudo.
   */
  writtenBy(model: ArtifactModel): Artifact {
    return this.copy({ model: Object.freeze({ ...model }) });
  }

  /**
   * O mesmo registro, na mesma revisao, com a classe que ele passa a ter quando `author` o grava (ADR 0082). O escritor faz a
   * mesma conta sobre o que esta gravado; isto e para quem devolve o registro na resposta.
   */
  signedBy(author: DataOrigin): Artifact {
    const origin = originAfter(author, this);
    return origin === this.origin ? this : this.copy({ origin });
  }

  /** O mesmo artefato, na mesma revisao, com o que nao e conteudo trocado. */
  private copy(changes: Partial<ArtifactBuildProps>): Artifact {
    return new Artifact(
      {
        id: this.id, userId: this.userId, name: this.name, type: this.type, schemaVersion: this.schemaVersion,
        data: this.data, tags: this.tags, derived: this.derived, model: this.model,
        projectId: this.projectId, createdByRunId: this.createdByRunId, idempotencyKey: this.idempotencyKey,
        bookmarkedAt: this.bookmarkedAt, origin: this.origin, contentRewritten: this.contentRewritten,
        customType: this.customType, revision: this.revision, createdAt: this.createdAt, updatedAt: this.updatedAt,
        ...changes,
      },
      this.registry,
    );
  }

  /** O que o pedido de construcao escreve no alimento: o conteudo calculado e o estado da geracao. */
  withGeneratedData(data: unknown): Artifact {
    return this.rebuild({ data, typeChanged: false });
  }

  private rebuild(changes: ArtifactReviseChanges & { typeChanged: boolean }): Artifact {
    const next = Artifact.build(
      {
        id: this.id,
        userId: this.userId,
        name: changes.name ?? this.name,
        type: changes.type ?? this.type,
        schemaVersion: changes.schemaVersion ?? (changes.typeChanged ? 1 : this.schemaVersion),
        data: changes.data !== undefined ? changes.data : this.data,
        tags: changes.tags ?? this.tags,
        derived: this.derived,
        model: this.model,
        projectId: changes.projectId === undefined ? this.projectId : changes.projectId,
        createdByRunId: this.createdByRunId,
        idempotencyKey: this.idempotencyKey,
        bookmarkedAt: this.bookmarkedAt,
        origin: this.origin,
        contentRewritten: this.contentRewritten,
        customType: this.customType,
        revision: this.revision + 1,
        createdAt: this.createdAt,
        updatedAt: new Date(),
      },
      this.registry,
    );
    // Compara o dado ja validado: e o que sera gravado.
    return sameContent(this.data, next.data) ? next : next.copy({ contentRewritten: true });
  }
}

/** Os valores contra os campos do tipo, em frases que o agente consegue corrigir. */
function assertCustomValues(type: CustomType | undefined, data: unknown): void {
  if (!type) return;
  const errors = customValuesErrors(type.fields, (data as CustomArtifactData).values);
  if (errors.length > 0) throw new ArtifactValidationError(errors.join("\n"));
}

/** O titulo que o artefato ganha quando ninguem deu um: o que o proprio tipo sugere. */
export function deriveArtifactName(type: string, data: unknown): string {
  const record = (data ?? {}) as Record<string, unknown>;
  switch (type) {
    case "text":
      return firstLine(typeof record.body === "string" ? record.body : "") || "Nota";
    case "news":
      return firstLine(typeof record.body === "string" ? record.body : "") || "Notícias";
    case "email_summary":
      return firstLine(typeof record.body === "string" ? record.body : "") || "Resumo de e-mail";
    case "whatsapp_summary":
      return firstLine(typeof record.body === "string" ? record.body : "") || "Resumo de WhatsApp";
    case "youtube_transcript":
      return firstLine(typeof record.body === "string" ? record.body : "") || "Transcrição";
    case "web_page":
      return firstLine(typeof record.body === "string" ? record.body : "") || "Página";
    case "food":
      return firstLine(typeof record.description === "string" ? record.description : "") || "Alimento";
    case "sleep":
      return "Sono";
    case "training":
      return "Treino";
    default:
      return "Artefato";
  }
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.slice(0, 100) ?? "";
}
