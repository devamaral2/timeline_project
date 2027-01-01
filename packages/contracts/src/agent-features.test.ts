import { describe, expect, it } from "vitest";
import {
  AGENT_FEATURE_GROUPS,
  AGENT_FEATURES,
  AGENT_PERMISSIONS,
  AGENT_SKILL_TOPICS,
  agentFeatureTags,
  type AgentPermission,
  type AgentReach,
  agentSkillTopic,
  defaultFeaturesOf,
  enabledFeatures,
  featuresAfterAccess,
  featuresOf,
  isAgentFeatureId,
  isProgramName,
  MAX_PROGRAM_NAME,
  permissionsOf,
  storedFeatures,
  SUGGESTED_PROGRAMS,
  switchesOf,
  withPermission,
} from "./agent-features";

describe("a lista de recursos", () => {
  it("nao repete id nem nome, e fica na ordem dos grupos da ficha", () => {
    const ids = AGENT_FEATURES.map((feature) => feature.id);
    const labels = AGENT_FEATURES.map((feature) => feature.label);
    const groups = [...new Set(AGENT_FEATURES.map((feature) => feature.group))];

    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
    expect(groups).toEqual([...AGENT_FEATURE_GROUPS]);
    expect(isAgentFeatureId("app.read")).toBe(true);
    expect(isAgentFeatureId("app.inexistente")).toBe(false);
  });

  it("cada skill tem um assunto, e tudo o que a ficha lista tem tags, menos os comandos", () => {
    const skills = AGENT_FEATURES.filter((feature) => feature.group === "skills").map((feature) => agentSkillTopic(feature.id));
    const listed = AGENT_FEATURES.filter((feature) => switchesOf("coder").includes(feature.id));

    expect([...new Set(skills)].sort()).toEqual([...AGENT_SKILL_TOPICS].sort());
    expect(AGENT_FEATURES.filter((feature) => feature.group !== "skills" && agentSkillTopic(feature.id))).toEqual([]);
    expect(listed.filter((feature) => agentFeatureTags(feature.id).length === 0).map((feature) => feature.group)).toEqual(["commands", "commands"]);
  });

  it("cada acesso oferece o que o menor oferece e mais", () => {
    const [app, web, code] = [featuresOf("organizador"), featuresOf("researcher"), featuresOf("coder")];

    expect(app).toContain("command.email");
    expect(app.some((id) => id.startsWith("web.") || id.startsWith("computer."))).toBe(false);
    expect(web).toEqual(expect.arrayContaining([...app, "web.read", "mcp.exa"]));
    expect(web).not.toContain("mcp.github");
    expect(code).toHaveLength(AGENT_FEATURES.length);
  });
});

describe("a lista guardada", () => {
  it("tudo ligado vira null, e o que o acesso nao oferece sai", () => {
    expect(storedFeatures("organizador", defaultFeaturesOf("coder"))).toBeNull();
    expect(storedFeatures("organizador", ["computer.terminal", "app.tasks", "app.read", "app.tasks"])).toEqual(["app.read", "app.tasks"]);
    expect(storedFeatures("organizador", [])).toEqual([]);
    expect(storedFeatures("coder", null)).toBeNull();
  });

  it("null abre em tudo o que o acesso oferece", () => {
    expect(enabledFeatures("researcher", null)).toEqual(defaultFeaturesOf("researcher"));
    expect(enabledFeatures("organizador", ["app.read", "web.read"])).toEqual(["app.read"]);
  });

  it("subir o acesso guarda o que estava desligado e liga o que so ele tem; descer corta", () => {
    const limited = defaultFeaturesOf("organizador").filter((id) => id !== "app.projects");

    const higher = featuresAfterAccess("organizador", "researcher", limited);

    expect(higher).toEqual(defaultFeaturesOf("researcher").filter((id) => id !== "app.projects"));
    expect(featuresAfterAccess("researcher", "organizador", higher)).toEqual(limited);
    expect(featuresAfterAccess("organizador", "coder", null)).toBeNull();
    // O que estava desligado so existia no acesso maior: no menor nao falta nada.
    expect(featuresAfterAccess("researcher", "organizador", defaultFeaturesOf("researcher").filter((id) => id !== "web.read"))).toBeNull();
  });
});

describe("apagar so vem ligado por quem o ligou", () => {
  it("null nunca o inclui, e a lista com ele nunca vira null", () => {
    for (const access of ["organizador", "researcher", "coder"] as const) {
      expect(featuresOf(access)).toContain("app.delete");
      expect(enabledFeatures(access, null)).not.toContain("app.delete");
      expect(storedFeatures(access, featuresOf(access))).toEqual(featuresOf(access));
      expect(switchesOf(access)).not.toEqual(expect.arrayContaining(["app.delete"]));
    }
    expect(featuresAfterAccess("organizador", "coder", featuresOf("organizador"))).toEqual(featuresOf("coder"));
  });
});

describe("as cinco permissoes (ADR 0109)", () => {
  const all = AGENT_PERMISSIONS.map(({ id }) => id);
  const open = (access: AgentReach["access"]): AgentReach => ({ access, features: null });
  /** Um agente com exatamente estas permissoes, ligadas e desligadas uma a uma. */
  const withOnly = (...wanted: AgentPermission[]) => all.reduce((reach, id) => withPermission(reach, id, wanted.includes(id)), open("coder"));

  it("sao as que o dono pediu, nesta ordem, e o nivel sem ajuste acende as dele, menos apagar", () => {
    expect(all).toEqual(["write", "delete", "read", "internet", "files"]);
    expect(permissionsOf(open("organizador"))).toEqual(["write", "read"]);
    expect(permissionsOf(open("researcher"))).toEqual(["write", "read", "internet"]);
    expect(permissionsOf(open("coder"))).toEqual(["write", "read", "internet", "files"]);
  });

  it("cada combinacao existe: as 32 ligam so o que dizem, e o nivel e o menor que as serve", () => {
    for (let mask = 0; mask < 2 ** all.length; mask += 1) {
      const wanted = all.filter((_, index) => mask & (1 << index));
      const reach = withOnly(...wanted);
      expect(permissionsOf(reach), wanted.join()).toEqual(wanted);
      expect(reach.access, wanted.join()).toBe(wanted.includes("files") ? "coder" : wanted.includes("internet") ? "researcher" : "organizador");
    }
  });

  it("desligar e ligar de novo volta ao que era, e so isso", () => {
    for (const access of ["organizador", "researcher", "coder"] as const) {
      for (const id of permissionsOf(open(access))) {
        expect(withPermission(withPermission(open(access), id, false), id, true), `${access}: ${id}`).toEqual(open(access));
      }
    }
  });

  it("arquivos sem internet: nem a pagina, nem os servidores de fora, nem o navegador", () => {
    const { access, features } = withPermission(open("coder"), "internet", false);
    const on = enabledFeatures(access, features);

    expect(access).toBe("coder");
    expect(on).toEqual(expect.arrayContaining(["computer.read", "computer.write", "computer.terminal", "computer.desktop", "skill.tdd"]));
    for (const id of ["web.read", "web.helper", "mcp.exa", "mcp.context7", "mcp.firecrawl", "mcp.github", "mcp.ai-memory", "computer.browser", "skill.web-research"]) expect(on, id).not.toContain(id);
  });

  it("a mudanca de uma nao mexe no que a pessoa ajustou nas outras", () => {
    const tuned: AgentReach = { access: "researcher", features: defaultFeaturesOf("researcher").filter((id) => id !== "app.projects" && id !== "app.ask") };

    const more = withPermission(withPermission(tuned, "delete", true), "files", true);

    expect(more.access).toBe("coder");
    expect(more.features).toEqual(featuresOf("coder").filter((id) => id !== "app.projects" && id !== "app.ask"));
    expect(withPermission(withPermission(more, "files", false), "delete", false)).toEqual(tuned);
  });

  it("o nivel so cai com a permissao que o segura: outra nao leva as skills de codigo nem o GitHub", () => {
    const withoutComputer: AgentReach = { access: "coder", features: defaultFeaturesOf("coder").filter((id) => !id.startsWith("computer.")) };
    expect(permissionsOf(withoutComputer)).toEqual(["write", "read", "internet"]);

    const deletes = withPermission(withoutComputer, "delete", true);
    expect(deletes.access).toBe("coder");
    expect(enabledFeatures(deletes.access, deletes.features)).toEqual(expect.arrayContaining(["app.delete", "skill.tdd", "mcp.github"]));
    expect(withPermission(deletes, "delete", false)).toEqual(withoutComputer);
    expect(withPermission(withoutComputer, "internet", false).access).toBe("coder");
    expect(withPermission(withoutComputer, "files", false).access).toBe("researcher");
  });

  it("uma skill e so texto: a de pesquisa, sozinha, nao acende a internet", () => {
    expect(permissionsOf({ access: "researcher", features: ["skill.web-research"] })).toEqual([]);
  });
});

describe("o nome de um programa", () => {
  it("aceita os sugeridos e nomes comuns; recusa pasta, espaco e o que o shell le de outro jeito", () => {
    for (const name of [...SUGGESTED_PROGRAMS, "g++", "python3.12", "docker-compose"]) expect(isProgramName(name), name).toBe(true);
    for (const name of ["", " git", "git status", "/usr/bin/git", "./run", "-x", "a;b", "$HOME", "a|b", "x".repeat(MAX_PROGRAM_NAME + 1)]) expect(isProgramName(name), name).toBe(false);
  });
});
