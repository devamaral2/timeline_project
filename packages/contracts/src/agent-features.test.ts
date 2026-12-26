import { describe, expect, it } from "vitest";
import {
  AGENT_FEATURE_GROUPS,
  AGENT_FEATURES,
  enabledFeatures,
  featuresAfterAccess,
  featuresOf,
  isAgentFeatureId,
  isProgramName,
  MAX_PROGRAM_NAME,
  storedFeatures,
  SUGGESTED_PROGRAMS,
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
    expect(storedFeatures("organizador", featuresOf("coder"))).toBeNull();
    expect(storedFeatures("organizador", ["computer.terminal", "app.tasks", "app.read", "app.tasks"])).toEqual(["app.read", "app.tasks"]);
    expect(storedFeatures("organizador", [])).toEqual([]);
    expect(storedFeatures("coder", null)).toBeNull();
  });

  it("null abre em tudo o que o acesso oferece", () => {
    expect(enabledFeatures("researcher", null)).toEqual(featuresOf("researcher"));
    expect(enabledFeatures("organizador", ["app.read", "web.read"])).toEqual(["app.read"]);
  });

  it("subir o acesso guarda o que estava desligado e liga o que so ele tem; descer corta", () => {
    const limited = featuresOf("organizador").filter((id) => id !== "app.projects");

    const higher = featuresAfterAccess("organizador", "researcher", limited);

    expect(higher).toEqual(featuresOf("researcher").filter((id) => id !== "app.projects"));
    expect(featuresAfterAccess("researcher", "organizador", higher)).toEqual(limited);
    expect(featuresAfterAccess("organizador", "coder", null)).toBeNull();
    // O que estava desligado so existia no acesso maior: no menor nao falta nada.
    expect(featuresAfterAccess("researcher", "organizador", featuresOf("researcher").filter((id) => id !== "web.read"))).toBeNull();
  });
});

describe("o nome de um programa", () => {
  it("aceita os sugeridos e nomes comuns; recusa pasta, espaco e o que o shell le de outro jeito", () => {
    for (const name of [...SUGGESTED_PROGRAMS, "g++", "python3.12", "docker-compose"]) expect(isProgramName(name), name).toBe(true);
    for (const name of ["", " git", "git status", "/usr/bin/git", "./run", "-x", "a;b", "$HOME", "a|b", "x".repeat(MAX_PROGRAM_NAME + 1)]) expect(isProgramName(name), name).toBe(false);
  });
});
