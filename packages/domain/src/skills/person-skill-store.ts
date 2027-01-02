/** Os textos de uma skill, pelo caminho dentro da pasta dela. Sempre ha um `SKILL.md`. */
export type SkillFiles = Readonly<Record<string, string>>;

/** Uma skill que a pessoa instalou (ADR 0097) ou escreveu (ADR 0110), sem os textos. A escrita por ela nao tem `source`, `path`, `commit` nem `tree`: vem vazios. */
export interface PersonSkill {
  id: string;
  name: string;
  description: string;
  /** `dono/repositorio`. */
  source: string;
  /** A pasta no repositorio; vazia quando ele inteiro e a skill. */
  path: string;
  /** O commit de onde os textos vieram. A skill nunca muda sozinha. */
  commit: string;
  /** O sha da pasta nesse commit: outro commit com o mesmo sha tem a mesma skill. */
  tree: string;
  onlyWhenAsked: boolean;
  /** Tem `scripts/` ou avisa que precisa de programas: so serve a quem tem o computador. */
  needsComputer: boolean;
}

export interface PersonSkillWithFiles extends PersonSkill {
  files: SkillFiles;
}

/** As skills de cada pessoa no `app.db`, instaladas e criadas. */
export interface PersonSkillStore {
  /** Na ordem do nome. */
  list(userId: string): Promise<PersonSkill[]>;
  /** As pedidas que ainda existem e sao desta pessoa, com os textos, na ordem do nome. */
  read(userId: string, ids: readonly string[]): Promise<PersonSkillWithFiles[]>;
  /** `decide` ve as da pessoa e diz a que gravar, numa transacao so: se ele lanca, nada muda. */
  save(userId: string, decide: (current: readonly PersonSkill[]) => PersonSkillWithFiles): Promise<PersonSkill>;
  /** `false` quando a skill nao existe para esta pessoa. */
  remove(userId: string, id: string): Promise<boolean>;
}
