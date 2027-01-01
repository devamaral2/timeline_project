/**
 * Fixtures dos projetos: as respostas de `GET /api/projects` e `POST /api/projects`, validadas pelos schemas
 * do contrato (o formulário da tarefa e a tela "Projetos" usam as mesmas), os textos da tela do web e as regras puras do código do projeto
 * (ADR 0103), para o Android dizer e decidir o mesmo.
 */
import { githubRepositoryFrom } from "../../../packages/contracts/src/external-writes";
import { createProjectInputSchema, projectSchema, projectSummarySchema } from "../../../packages/contracts/src/schemas";
import { CODE_PLACE_LABELS, CODE_PLACES, githubPage, projectCodeText, projectSummaryLine } from "../../../apps/web/src/lib/projects/project-code";
import { projectBackLink } from "../../../apps/web/src/lib/projects/project-origin";
import { PROJECTS_TEXTS } from "../../../apps/web/src/lib/projects/texts";
import { ACAI_PROJECT, AGENT_SKILLS_PROJECT, PERSONAL_PROJECT, TIMELINE_PROJECT } from "./project";

/** A lista como a API a devolve: `diario` primeiro e os outros por nome. */
const none = { description: "", repository: null, computers: [] };
const DESK = { id: "00000000-0000-4000-8000-000000000001", name: "mesa-linux" };
const NOTEBOOK = { id: "00000000-0000-4000-8000-000000000002", name: "notebook" };
const list = [
  { ...PERSONAL_PROJECT, ...none },
  { ...ACAI_PROJECT, ...none, description: "\n  Receitas da casa.\nE as da vó.", computers: [DESK] },
  { ...AGENT_SKILLS_PROJECT, ...none, repository: "ana/agent-skills" },
  { ...TIMELINE_PROJECT, description: "A linha do tempo do Braid.", repository: "ana/braid", computers: [DESK, NOTEBOOK] },
];

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) ?? null }));

/** Os textos sem argumento. `visitor` fica de fora: o app não tem o visitante só leitura do web (ADR 0027). */
const plainTexts = Object.fromEntries(Object.entries(PROJECTS_TEXTS).filter(([name, value]) => typeof value === "string" && name !== "visitor"));

export function projectsFixtures(): Record<string, unknown> {
  return {
    "projects-list": projectSummarySchema.array().parse(list),
    "projects-created": projectSchema.parse({ id: "project-new", name: "braid", personal: false, glyph: "benzene", glyphChosen: false, hue: 4 }),
    "projects-create-input": createProjectInputSchema.parse({ name: "braid" }),
    /** Os corpos da tela "Novo projeto": o repositório vai como `dono/nome`, e o campo vazio não vai. */
    "projects-create-inputs": [
      createProjectInputSchema.parse({ name: "braid", description: "O app.", repository: "ana/braid" }),
      createProjectInputSchema.parse({ name: "braid", description: "O app." }),
      createProjectInputSchema.parse({ name: "braid" }),
    ],
    "projects-texts": {
      plain: plainTexts,
      folderOn: cases(PROJECTS_TEXTS.folderOn, [["mesa-linux"]]),
      folderNotLinked: cases(PROJECTS_TEXTS.folderNotLinked, [["braid"]]),
      folderLinked: cases(PROJECTS_TEXTS.folderLinked, [["mesa-linux"]]),
      repositoryOpen: cases(PROJECTS_TEXTS.repositoryOpen, [["ana/braid"]]),
      codePlaces: CODE_PLACES.map((place) => ({ place, label: CODE_PLACE_LABELS[place] })),
      /** O voltar dos detalhes do projeto aberto pela tela "Projetos". */
      projectBack: projectBackLink("user-1", "/user-1/projetos"),
    },
    "projects-rules": {
      projectCodeText: cases(projectCodeText, list.map(({ repository, computers }) => [{ repository, computers }])),
      projectSummaryLine: cases(projectSummaryLine, list.map(({ description }) => [{ description }])),
      githubPage: cases(githubPage, [["ana/braid"]]),
      githubRepositoryFrom: cases(githubRepositoryFrom, [
        "Ana/Braid", " ana/braid ", "https://github.com/ana/braid", "github.com/ana/braid/", "https://www.github.com/Ana/Braid.git",
        "https://github.com/ana/braid/tree/main/docs", "https://github.com/ana/braid?tab=readme", "https://github.com/ana/braid#leia", "HTTPS://GitHub.com/ana/braid",
        "git@github.com:ana/braid.git", "ssh://git@github.com/ana/braid.git", "ana/braid.git",
        "", "braid", "ana/", "ana/braid/tree", "https://gitlab.com/ana/braid", "https://github.com/ana", "https://github.com.evil.com/ana/braid",
        "https://evil.com/github.com/ana/braid", "ana/..", "a b/c", "/home/ana/braid", "joão/app",
      ].map((text) => [text])),
    },
  };
}
