/**
 * Fixtures dos agentes da pessoa (spec #509): o que `/api/ai/agents` devolve, os textos da tela e da ficha e as regras do
 * web (nome, rascunho, exemplo, corpo do pedido, recusa e modelo na tela), com entradas e saídas que o Kotlin reproduz.
 */
import {
  agentFileText, MAX_PERSON_AGENT_HOW, MAX_PERSON_AGENT_NAME, MAX_PERSON_AGENT_WHEN, PERSON_AGENT_ERROR_CODES, PERSON_AGENT_ERROR_MESSAGES,
  PERSON_AGENT_ICONS, personAgentName, personAgentNameKey, RESERVED_PERSON_AGENT_NAMES,
} from "../../../packages/contracts/src/person-agents";
import { AGENT_FEATURES, AGENT_PERMISSIONS, agentFeatureCondition, agentFeatureTags, APP_SKILL_NAMES, defaultFeaturesOf, featuresOf, isProgramName, MAX_PROGRAMS, SUGGESTED_PROGRAMS, switchesOf } from "../../../packages/contracts/src/agent-features";
import {
  AGENT_MAIN_FILE, isCreatedSkill, MAX_SKILL_DESCRIPTION, MAX_SKILL_INSTRUCTIONS, MAX_SKILL_NAME, MAX_SKILL_SOURCE, SKILL_ERROR_CODES, SKILL_ERROR_MESSAGES, SKILL_MAIN_FILE,
  SKILL_STATES, skillFileText, skillName, skillText, type SkillTextInput, skillTextProblems,
} from "../../../packages/contracts/src/agent-skills";
import { availableSkillsSchema, installedSkillSchema, modelOptionsSchema, personAgentSchema, personAgentsSchema, readableFilesSchema, skillInstallationSchema } from "../../../packages/contracts/src/schemas";
import { DEFAULT_PERSON_AGENTS, PERSON_AGENT_EXAMPLES } from "../../../packages/domain/src/person-agents/types/default-person-agents";
import {
  agentDraft, type AgentDraft, createInput, draftErrors, limitName, modelSummary, NEW_DRAFT, refusal, updateInput, withTemplate,
} from "../../../apps/web/src/lib/person-agents/form";
import {
  type FeatureGroup, featureGroups, featureTabs, groupOf, isSearching, permissionItems, programError, programItems, searchFeatures, showsPrograms, taggedGroups, withAnyProgram, withItems, withPermissionItem, withProgram, withTypedProgram,
} from "../../../apps/web/src/lib/person-agents/features";
import {
  AGENT_TEXTS, BEHIND_LIMITS, BEHIND_NOTES, CONDITION_TEXTS, FEATURE_TABS, GROUP_LABELS, ICON_LABELS, MODEL_REFUSALS, REMOVE_NOTES, SKILL_SOURCES,
} from "../../../apps/web/src/lib/person-agents/texts";
import { isMarkdownFile, linkedFile } from "../../../apps/web/src/lib/person-agents/file-links";
import { installNotice, skillAction, skillErrorText, skillWarnings, withInstalled } from "../../../apps/web/src/lib/person-agents/skills";
import { EMPTY_SKILL, SKILL_TEXT_FIELDS, skillTextErrors, skillTextRefusal, writtenText } from "../../../apps/web/src/lib/person-agents/written-skills";
import type { PickerTargetKind } from "../../../apps/web/src/lib/model-picker/rules";
import { PICKER_OPTIONS } from "./model-picker";

const PRIVATE = ["anthropic", "openrouter"];

/** Os arquivos de uma skill e os links que o texto deles traz. */
const LINKED_PATHS = ["SKILL.md", "tests.md", "references/medidas.md", "references/com espaço.md", "a+b.md", "scripts/run.sh"];
const LINKS: readonly (readonly [from: string, href: string])[] = [
  ["SKILL.md", "tests.md"], ["SKILL.md", "./references/medidas.md#porções"], ["SKILL.md", "tests.md?x=1"], ["SKILL.md", "scripts/run.sh"], ["SKILL.md", "a+b.md"],
  ["references/medidas.md", "../SKILL.md"], ["references/medidas.md", "com%20espa%C3%A7o.md"], ["references/medidas.md", "com espaço.md"], ["references/medidas.md", "SKILL.md"],
  ["SKILL.md", ""], ["SKILL.md", "#parte"], ["SKILL.md", "outro.md"], ["SKILL.md", "/SKILL.md"], ["SKILL.md", "../SKILL.md"], ["SKILL.md", "%E0%A4%A.md"], ["SKILL.md", "https://exemplo.dev/SKILL.md"],
];

type Access = "organizador" | "researcher" | "coder" | null;

const agent = (
  id: string, kind: string, origin: string | null, name: string, icon: string, when: string, how: string, access: Access,
  model: AgentDraft["model"] = null,
) => ({ id, kind, origin, name, icon, when, how, access, features: null, skills: [] as string[], programs: null, model });

const factory = (origin: string, id: string, model: AgentDraft["model"] = null) => {
  const template = DEFAULT_PERSON_AGENTS.find((entry) => entry.origin === origin);
  if (!template) throw new Error(`pronto desconhecido: ${origin}`);
  const { kind, name, icon, when, how, access } = template;
  return agent(id, kind, origin, name, icon, when, how, access, model);
};

const AGENTS = [
  // O que a pessoa desligou volta como foi salvo.
  {
    ...factory("programmer", "ag-programmer", { provider: "claude_code", model: "opus", effort: "high" }),
    features: ["app.read", "computer.read", "computer.terminal"], programs: ["git", "docker"],
  },
  factory("researcher", "ag-researcher"),
  factory("reviewer", "ag-reviewer"),
  {
    ...agent(
      "ag-nutri", "receiver", null, "Nutrição", "apple", "Refeições, receitas e mercado",
      "Use primeiro o que já tenho em casa. Receitas de até 40 minutos.", "organizador",
    ),
    skills: ["sk-receitas"],
  },
  factory("checker", "ag-checker"),
  factory("helper", "ag-helper"),
];

const COMMIT = "a".repeat(40);

const skillTexts = (name: string, description: string, part: { onlyWhenAsked?: boolean; needsComputer?: boolean } = {}) => ({
  name, description, url: `https://github.com/dono/skills/blob/${COMMIT}/${name}/SKILL.md`, onlyWhenAsked: false, needsComputer: false, ...part,
});

/** Uma skill escrita pela pessoa: sem repositório nem endereço. */
const written = (id: string, text: SkillTextInput) => {
  const { name, description } = skillText(text);
  return installedSkillSchema.parse({ id, source: "", url: "", name, description, onlyWhenAsked: false, needsComputer: false });
};

const NOTES: SkillTextInput = { name: "Notas da Versão", description: "Use quando eu pedir: o que mudou", instructions: "# Passos\n\n1. Leia os commits.\n" };
const DIARY: SkillTextInput = { name: "diario", description: 'Escreve o "diário" do dia', instructions: "---\nname: x\n---\n\nUm parágrafo só." };

const SKILLS = [
  written("sk-diario", DIARY),
  { id: "sk-planilhas", source: "dono/skills", ...skillTexts("planilhas", "Lê e escreve planilhas", { needsComputer: true }) },
  { id: "sk-receitas", source: "dono/skills", ...skillTexts("receitas", "Monta receitas com o que há em casa") },
];

/** Um repositório com uma skill em cada estado. */
const AVAILABLE = availableSkillsSchema.parse({
  source: "dono/skills",
  commit: COMMIT,
  skills: [
    { path: "skills/pdf", state: "new", ...skillTexts("pdf", "Lê e preenche PDFs") },
    { path: "skills/tdd", state: "app", ...skillTexts("tdd", "Testes primeiro") },
    { path: "skills/receitas", state: "installed", ...skillTexts("receitas", "Monta receitas com o que há em casa") },
    { path: "skills/planilhas", state: "update", ...skillTexts("planilhas", "Lê e escreve planilhas", { needsComputer: true, onlyWhenAsked: true }) },
  ],
});

const INSTALLATION = skillInstallationSchema.parse({
  skill: { id: "sk-pdf", source: "dono/skills", ...skillTexts("pdf", "Lê e preenche PDFs") }, skippedFiles: 2,
});

/** Uma skill com um arquivo de apoio, e a base de um acesso como o servidor a manda. */
const SKILL_FILES = readableFilesSchema.parse({
  files: [
    { path: SKILL_MAIN_FILE, content: "---\nname: receitas\n---\n\n# Receitas\n" },
    { path: "references/medidas.md", content: "Uma xícara tem 240 ml.\n" },
  ],
});
const ROLE_FILES = readableFilesSchema.parse({ files: [{ path: AGENT_MAIN_FILE, content: "# Papel: organizador\n\nVocê cuida das tarefas.\n" }] });

const router = { model: null, status: "app", providers: PRIVATE };

const PERSON = personAgentsSchema.parse({ router, agents: AGENTS, removed: [], examples: PERSON_AGENT_EXAMPLES, skills: SKILLS });

/** A mesma pessoa depois de remover o Revisor e o Verificador: os dois voltam como exemplo na ficha. */
const WITHOUT = personAgentsSchema.parse({
  router,
  agents: AGENTS.filter((entry) => entry.origin !== "reviewer" && entry.origin !== "checker"),
  removed: DEFAULT_PERSON_AGENTS.filter((entry) => entry.origin === "reviewer" || entry.origin === "checker"),
  examples: PERSON_AGENT_EXAMPLES,
  skills: [],
});

const SAVED = personAgentSchema.parse(
  agent("ag-financas", "receiver", null, "Finanças", "wallet", "Contas, gastos e orçamento do mês", "", "organizador"),
);

/** O Revisor depois de salvo com outro nome, ícone e acesso. */
const EDITED = personAgentSchema.parse(
  agent("ag-reviewer", "receiver", "reviewer", "Crítico", "scale", "Conferir um trabalho pronto", "", "researcher"),
);

const NAMES = [
  "", "   ", "Nutrição", "  nutricao  ", "NUTRIÇÃO", "Nutric\u0327a\u0303o", "Meu\u00a0\u00a0agente", "\ufeffPlanos\ufeff",
  "a\u200bb", "a\u00adb", "x\t\ny\u000bz", "a\u0007b", "a\u0085b", "a\u2028b\u3000c", "İstanbul", "Straße", "ΟΔΟΣ", "😀 Emoji",
  "  CONVERSA ", "Rotéador", "\u200b", "́",
];

const LONG = ["a".repeat(30), "a".repeat(31), "😀".repeat(30), "😀".repeat(31), "é".repeat(29) + "😀x", "curto"];

const SKILL_NAMES = [
  "", "  ", "Notas da Versão", "/notas", "//a b", "--a--b--", "a - b", "A_B", "nota!", "Ação\u00a0\ufeffrápida", "\u2028a\u3000b", "İstanbul", "ΟΔΟΣ", "😀", "a\u0301e", "-", "tdd", "/", "a/b", "9",
];

/** O que a pessoa escreveu numa skill, do vazio ao que passa do limite. */
const SKILL_TEXTS: SkillTextInput[] = [
  EMPTY_SKILL,
  NOTES,
  DIARY,
  { name: "nota!", description: " duas\n\tlinhas\u0007 ", instructions: "a\r\nb\rc\n\n" },
  { name: "TDD", description: 'C:\\pasta "x"', instructions: "\ufeff x \u00a0" },
  { name: "a".repeat(64), description: "d".repeat(MAX_SKILL_DESCRIPTION), instructions: "i".repeat(MAX_SKILL_INSTRUCTIONS) },
  { name: "a".repeat(65), description: "d".repeat(MAX_SKILL_DESCRIPTION + 1), instructions: "i".repeat(MAX_SKILL_INSTRUCTIONS + 1) },
  { name: "😀".repeat(40), description: "😀".repeat(513), instructions: "x" },
];

const draft = (part: Partial<AgentDraft> = {}): AgentDraft => ({ ...NEW_DRAFT, ...part });

const opus = { provider: "claude_code", model: "opus", effort: "high" as const, ultracode: true };
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "none" as const };
const openai = { provider: "openai", model: "gpt-6.2-sol", effort: "low" as const };

const DRAFTS: AgentDraft[] = [
  draft({ name: "Site", when: "x", access: "coder", features: ["computer.terminal"], programs: ["git"], typedProgram: "docker" }),
  draft({ name: "Site", when: "x", access: "coder", programs: ["git"], typedProgram: "git push" }),
  draft(),
  draft({ model: opus, modelChanged: true }),
  draft({ name: "  Jardim  ", icon: "house", when: "  Plantas ", how: " Regue pouco. ", access: "coder", model: haiku }),
  draft({ name: "nutricao", when: "x" }),
  draft({ name: " Conversa ", when: "x" }),
  draft({ name: "roteador", when: "x" }),
  draft({ name: "a".repeat(31), when: "b".repeat(201), how: "c".repeat(2001) }),
  draft({ name: "a".repeat(30), when: "b".repeat(200), how: "c".repeat(2000) }),
  draft({ name: "😀".repeat(30), when: "😀".repeat(200), how: "😀".repeat(2000) }),
  draft({ kind: "checker", origin: "checker", name: "Verificador", icon: "shield", how: "c".repeat(2001), model: openai, modelChanged: true }),
  draft({ kind: "helper", origin: "helper", name: "Subagente", icon: "bot", how: "c".repeat(2001), model: openai }),
  draft({ kind: "receiver", origin: "reviewer", name: "Revisor", icon: "glasses", when: "Conferir", skills: ["sk-receitas"], modelChanged: true }),
];

const LIMITS: AgentDraft[] = [
  draft(),
  draft({ access: "researcher", features: ["app.read", "web.read"], skills: ["sk-receitas", "sk-sumiu"] }),
  draft({ access: "coder", skills: ["sk-planilhas", "sk-receitas"] }),
  draft({ access: "coder", features: ["app.projects", "computer.desktop"], programs: ["git", "docker"], typedProgram: " terraform " }),
  draft({ access: "coder", programs: [], typedProgram: "git push" }),
  // Arquivos sem internet, e com apagar: o que os três níveis não sabiam dizer.
  draft({ access: "coder", features: ["app.read", "app.delete", "computer.read", "computer.terminal", "skill.web-research"] }),
  // Sem nenhuma ferramenta do computador: mexer em outra permissão não leva o que só o código oferece.
  draft({ access: "coder", features: ["app.read", "web.read", "mcp.github", "skill.tdd"] }),
  draft({ access: "coder", programs: ["git"], typedProgram: "git" }),
  draft({ access: "coder", features: [], programs: ["git"], typedProgram: "/bin/sh" }),
  draft({ access: "coder", programs: Array.from({ length: MAX_PROGRAMS }, (_, index) => `p${index}`), typedProgram: "mais" }),
];

/** Liga ou desliga os interruptores que `matches` escolhe, como a ficha faz. */
const turn = (item: AgentDraft, matches: (id: string, group: string) => boolean, on: boolean) =>
  withItems(item, featureGroups(item, SKILLS).flatMap(({ group, items }) => items.filter(({ id }) => matches(id, group))), on);

/** O que se digita na busca: acento, caixa, mais de uma palavra, tag, comando, grupo, skill da pessoa e o que não existe. */
const SEARCHES = [
  "", "  ", "#", "/ #", "busca", "BUSCA", "página", "pagina web", "#github", "/", "/compact", "git\u00a0issue", "internet", "receitas", "planilhas casa", "servidores mcp", "nada disso", "##busca //x",
];

const countsOf = (groups: readonly FeatureGroup[]) => groups.map(({ group, count, items }) => ({ group, count, ids: items.map(({ id }) => id) }));

const PROGRAM_NAMES = [
  ...SUGGESTED_PROGRAMS, "g++", "python3.12", "docker-compose", "", " git", "git status", "/usr/bin/git", "./run", "-x", "a;b", "$HOME", "a\n", "é",
  "x".repeat(40), "x".repeat(41),
];

const TEMPLATES = [...PERSON_AGENT_EXAMPLES, ...DEFAULT_PERSON_AGENTS];

const CODES = [...PERSON_AGENT_ERROR_CODES, ...Object.keys(MODEL_REFUSALS), "sensitive_data", "desconhecido", "toString", ""];

const KINDS: PickerTargetKind[] = ["conversation", "default", "router", "checker", "helper", "agent"];

/** Os campos ausentes do resultado viram `null`, para o Kotlin ler sempre as mesmas chaves. */
const summaryOf = ({ name, via, logo }: ReturnType<typeof modelSummary>) => ({
  name,
  via: via ?? null,
  company: logo?.company ?? null,
  provider: logo?.provider ?? null,
});

function texts(): Record<string, unknown> {
  const samples: Record<string, readonly (readonly string[])[]> = {
    editAgent: [["Nutrição"]],
    rowLabel: [["Revisor", "Conferir um trabalho pronto", "Igual à conversa", "Editar"]],
    changeIcon: [["Lâmpada"]],
    changeModel: [["Opus 5.5"]],
    someOn: [["3", "10"]],
    programLimit: [["60"]],
    results: [["1"], ["3"]],
    noResults: [["exa"]],
    removeTitle: [["Nutrição"]],
    ...Object.fromEntries(
      ["readSkillLabel", "installLabel", "updateSkillLabel", "installedOn", "installedOff", "updated", "removeSkillLabel", "removeSkillTitle", "skillRemoved", "editSkillLabel", "skillTaken", "skillCreated", "skillEdited"]
        .map((key) => [key, [["pdf"]]]),
    ),
    readSkillFiles: [["pdf"]],
    availableSkills: [["dono/skills"]],
    skippedFiles: [["2"]],
    created: [["Finanças"]],
    saved: [["Crítico"]],
    removed: [["Nutrição"]],
  };
  return Object.fromEntries(
    Object.entries(AGENT_TEXTS).map(([key, value]) => {
      if (typeof value !== "function") return [key, value];
      const run = value as (...args: string[]) => string;
      if (!samples[key]) throw new Error(`texto sem exemplo: ${key}`);
      return [key, samples[key].map((args) => ({ args, result: run(...args) }))];
    }),
  );
}

export function personAgentFixtures(): Record<string, unknown> {
  const { companies } = modelOptionsSchema.parse(PICKER_OPTIONS);
  const models = [null, opus, haiku, openai, { provider: "openrouter", model: "sumiu/modelo", effort: "medium" as const }];

  return {
    "person-agents": PERSON,
    "person-agents-removed": WITHOUT,
    "person-agent-saved": SAVED,
    "person-agent-edited": EDITED,
    "skills-available": AVAILABLE,
    "skill-installed": INSTALLATION,
    "skill-files": SKILL_FILES,
    "role-files": ROLE_FILES,
    "skill-created": written("sk-notas", NOTES),
    "skill-edited": written("sk-diario", { ...DIARY, name: "resumo" }),
    "skill-created-files": readableFilesSchema.parse({ files: [{ path: SKILL_MAIN_FILE, content: skillFileText(skillText(DIARY)) }] }),
    "person-agent-refusals": {
      skillSource: { error: SKILL_ERROR_MESSAGES.skill_source_not_found, code: "skill_source_not_found" },
      taken: { error: PERSON_AGENT_ERROR_MESSAGES.agent_name_taken, code: "agent_name_taken" },
      sensitiveSkill: { error: "Parece ter uma senha no texto.", code: "sensitive_data" },
      modelKey: { error: "Falta a chave.", code: "model_key_missing" },
    },
    "person-agent-rules": {
      texts: texts(),
      permissions: AGENT_PERMISSIONS.map(({ id, label, hint }) => ({
        id, label, hint, features: AGENT_FEATURES.filter((feature) => (feature as { needs?: readonly string[] }).needs?.includes(id)).map((feature) => feature.id),
      })),
      optInFeatures: featuresOf("coder").filter((id) => !defaultFeaturesOf("coder").includes(id)),
      permissionOnlyFeatures: featuresOf("coder").filter((id) => !switchesOf("coder").includes(id)),
      accessLevels: ["organizador", "researcher", "coder"],
      icons: PERSON_AGENT_ICONS.map((icon) => ({ icon, label: ICON_LABELS[icon] })),
      features: AGENT_FEATURES.map((feature) => {
        const { id, from, label, hint } = feature;
        return { id, group: groupOf(feature), from, label, hint, tags: agentFeatureTags(id), condition: agentFeatureCondition(id) ?? null };
      }),
      featureConditions: CONDITION_TEXTS,
      featureGroupTexts: Object.entries(GROUP_LABELS).map(([group, label]) => ({ group, label })),
      featureTabs: FEATURE_TABS,
      suggestedPrograms: SUGGESTED_PROGRAMS,
      maxPrograms: MAX_PROGRAMS,
      programNames: PROGRAM_NAMES.map((name) => ({ name, valid: isProgramName(name) })),
      limitCases: LIMITS.map((item) => ({
        draft: item,
        groups: featureGroups(item, SKILLS).map(({ group, count, items }) => ({ group, count, items })),
        tabs: featureTabs(item, SKILLS).map(({ tab, groups, on, count, tags }) => ({ tab, groups: groups.map(({ group }) => group), on, count, tags })),
        showsPrograms: showsPrograms(item),
        programError: programError(item) ?? null,
        programItems: programItems(item.programs ?? []),
        withTypedProgram: withTypedProgram(item),
        withoutProjects: turn(item, (id) => id === "app.projects", false),
        withProjects: turn(item, (id) => id === "app.projects", true),
        allSkills: turn(item, (_id, group) => group.startsWith("skills."), true),
        noSkills: turn(item, (_id, group) => group.startsWith("skills."), false),
        onlyInstalled: turn(item, (id) => id === "sk-receitas", true),
        anyProgram: withAnyProgram(item, true),
        chosenPrograms: withAnyProgram(item, false),
        withGit: withProgram(item, "git", true),
        withoutGit: withProgram(item, "git", false),
        permissions: permissionItems(item).filter(({ on }) => on).map(({ id }) => id),
        withPermission: Object.fromEntries(AGENT_PERMISSIONS.map(({ id }) => [id, { on: withPermissionItem(item, id, true), off: withPermissionItem(item, id, false) }])),
      })),
      findCases: LIMITS.slice(0, 3).map((item) => {
        const tabs = featureTabs(item, SKILLS);
        return {
          draft: item,
          tags: tabs.flatMap(({ tab, groups, tags }) => tags.map((tag) => ({ tab, tag, groups: countsOf(taggedGroups(groups, tag)) }))),
          searches: SEARCHES.map((query) => ({
            query, searching: isSearching(query), matches: searchFeatures(tabs, query).map(({ tab, items }) => ({ tab, ids: items.map(({ id }) => id) })),
          })),
        };
      }),
      skillSources: SKILL_SOURCES,
      maxSkillSource: MAX_SKILL_SOURCE,
      skillActions: SKILL_STATES.map((state) => ({ state, ...skillAction(state) })),
      skillCases: AVAILABLE.skills.map((skill) => ({ path: skill.path, warnings: skillWarnings(skill) })),
      installCases: SKILL_STATES.flatMap((before) =>
        (["organizador", "researcher", "coder"] as const).flatMap((access) =>
          [INSTALLATION, ...SKILLS.filter((skill) => skill.needsComputer || isCreatedSkill(skill)).map((skill) => ({ skill, skippedFiles: 0 }))].map((installation) => {
            const item = draft({ access, skills: ["sk-receitas"] });
            return { before, installation, draft: item, result: withInstalled(item, installation, before), notice: installNotice(access, installation, before) };
          }))),
      skillErrorMessages: SKILL_ERROR_MESSAGES,
      skillErrors: [...SKILL_ERROR_CODES, "desconhecido", "toString", ""].map((code) => ({ code, text: skillErrorText(code) })),
      appSkillNames: APP_SKILL_NAMES,
      skillLimits: { name: MAX_SKILL_NAME, description: MAX_SKILL_DESCRIPTION, instructions: MAX_SKILL_INSTRUCTIONS },
      skillNames: SKILL_NAMES.map((raw) => ({ raw, name: skillName(raw) })),
      skillTexts: SKILL_TEXTS.map((input) => {
        const text = skillText(input);
        const file = skillFileText(text);
        return {
          input, text, file, problems: skillTextProblems(text), errors: skillTextErrors(input, null, SKILLS), ownErrors: skillTextErrors(input, "sk-diario", SKILLS),
          written: writtenText({ ...written("sk", NOTES), name: text.name, description: text.description }, [{ path: SKILL_MAIN_FILE, content: file }]),
        };
      }),
      skillTextFields: SKILL_TEXT_FIELDS,
      skillRefusals: [...SKILL_ERROR_CODES, "sensitive_data", "toString", ""].map((code) => ({ code, name: "/Notas da Versão", result: skillTextRefusal(code, "/Notas da Versão") })),
      agentFiles: [
        { name: "", how: "x" }, { name: " \u200b", how: "" }, { name: "  Meu  agente ", how: "" }, { name: "Nutrição", how: " Regue pouco.\n\nE mais. \n" }, { name: "$1 \"aspas\"", how: "$&" },
      ].map((item) => ({ base: "\n# Papel\n\nRegras.\n", ...item, result: agentFileText("\n# Papel\n\nRegras.\n", item) })),
      markdownFiles: [...LINKED_PATHS, "LEIA.MD", "a/b.markdown", "md", "notas.md.txt"].map((path) => ({ path, markdown: isMarkdownFile(path) })),
      linkedFiles: LINKS.map(([from, href]) => ({ paths: LINKED_PATHS, from, href, result: linkedFile(LINKED_PATHS, from, href) ?? null })),
      behindLimits: BEHIND_LIMITS,
      behindNotes: BEHIND_NOTES,
      removeNotes: REMOVE_NOTES,
      modelRefusals: MODEL_REFUSALS,
      errorMessages: PERSON_AGENT_ERROR_MESSAGES,
      reservedNames: RESERVED_PERSON_AGENT_NAMES,
      limits: { name: MAX_PERSON_AGENT_NAME, when: MAX_PERSON_AGENT_WHEN, how: MAX_PERSON_AGENT_HOW },
      names: NAMES.map((raw) => ({ raw, name: personAgentName(raw), key: personAgentNameKey(raw) })),
      limitName: LONG.map((raw) => ({ raw, result: limitName(raw) })),
      newDraft: NEW_DRAFT,
      agentDraft: PERSON.agents.map((entry) => ({ agent: entry.id, result: agentDraft(entry) })),
      withTemplate: DRAFTS.filter((item) => item.name === "").concat(
        [haiku, openai].map((model) => draft({ name: "x", model, modelChanged: true })),
      ).flatMap((item) =>
        TEMPLATES.flatMap((template) =>
          [[], PRIVATE].map((providers) => ({
            draft: item, template, providers, result: withTemplate(item, template, providers),
          })))),
      draftErrors: DRAFTS.flatMap((item) =>
        [null, "ag-nutri"].map((agentId) => ({ draft: item, agentId, result: draftErrors(item, agentId, PERSON.agents) }))),
      createInput: DRAFTS.map((item) => ({ draft: item, result: createInput(item) })),
      updateInput: DRAFTS.map((item) => ({ draft: item, result: updateInput(item) })),
      refusal: CODES.map((code) => ({ code, result: refusal(code) ?? null })),
      modelSummary: KINDS.flatMap((kind) =>
        models.map((model) => ({ kind, model, result: summaryOf(modelSummary(kind, model, companies)) }))),
    },
  };
}
