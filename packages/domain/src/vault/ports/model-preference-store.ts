import type { ModelEffort } from "@repo/contracts";

/** O que a pessoa escolheu como modelo padrao (spec #434, #479). */
export interface ModelPreferenceChoice {
  provider: string;
  model: string;
  effort: ModelEffort;
  /** O Modo rapido e o Ultracode; ausentes, desligados. */
  fast?: boolean;
  ultracode?: boolean;
  /** So um provedor que nao coleta dados atende; ausente, o app nao exige nada. */
  noDataCollection?: boolean;
}

export interface ModelPreferenceRecord extends ModelPreferenceChoice {
  updatedAt: Date;
}

/** O modelo do roteador que a pessoa escolheu (spec #434, #481). */
export interface RouterModelPreference {
  provider: string;
  model: string;
}

/** O modelo do roteador de cada pessoa no `app.db`, a parte do padrao; sem linha, vale o do app. */
export interface RouterModelPreferenceStore {
  getRouter(userId: string): Promise<RouterModelPreference | undefined>;
  setRouter(userId: string, choice: RouterModelPreference, now?: Date): Promise<void>;
  clearRouter(userId: string): Promise<void>;
}

/** O modelo padrao de cada pessoa no `app.db`; a API grava e le, o worker le a cada turno. */
export interface ModelPreferenceStore {
  get(userId: string): Promise<ModelPreferenceRecord | undefined>;
  /** Troca o padrao da pessoa. */
  set(userId: string, choice: ModelPreferenceChoice, now?: Date): Promise<ModelPreferenceRecord>;
  /** Grava o padrao so quando a pessoa ainda nao tem um; devolve o que ficou (o novo ou o que ja existia). */
  setIfAbsent(userId: string, choice: ModelPreferenceChoice, now?: Date): Promise<ModelPreferenceRecord>;
  /** Apaga o padrao; o proximo provedor ligado pode virar o padrao outra vez. */
  clear(userId: string): Promise<void>;
}
