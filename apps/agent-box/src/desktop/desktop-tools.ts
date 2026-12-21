import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { BROWSER_FOLDER } from "../browser/playwright-mcp";
import { cappedText, type OutputSpill } from "../workspace/output";
import { evaluateBashCommand } from "../workspace/permission-gate";
import type { BoxTool } from "../workspace/tool";
import type { AgentDesktopProcess, DesktopToolDefinition } from "./agent-desktop";

/**
 * A lista fechada do que o box repassa do `agent-desktop` (75 ferramentas): so o laco de observar e agir. Sem sandbox, sessoes, traces,
 * notificacoes, clipboard e teclas presas. Comando de terminal e o `bash` do box; nao ha um segundo shell.
 */
export const DESKTOP_TOOLS: ReadonlySet<string> = new Set([
  "desktop_skills_get",
  "desktop_snapshot",
  "desktop_find",
  "desktop_get",
  "desktop_screenshot",
  "desktop_wait",
  "desktop_list_apps",
  "desktop_list_windows",
  "desktop_focus_window",
  "desktop_launch",
  "desktop_close_app",
  "desktop_click",
  "desktop_double_click",
  "desktop_right_click",
  "desktop_type",
  "desktop_set_value",
  "desktop_select",
  "desktop_toggle",
  "desktop_press",
  "desktop_scroll",
  "desktop_hover",
  "desktop_drag",
  "desktop_mouse_click",
]);

/** Para onde o print vai e o que se diz dele: quem escolhe o arquivo e o box, nunca o modelo. */
const SCREENSHOT_ARGUMENT = "output_path";

/** A lista do `agent-desktop` cortada na lista fechada, sem o argumento do arquivo do print. */
export function offeredDesktopTools(definitions: readonly DesktopToolDefinition[]): DesktopToolDefinition[] {
  return definitions
    .filter((definition) => DESKTOP_TOOLS.has(definition.name))
    .map((definition) => {
      if (definition.name !== "desktop_screenshot") return definition;
      const { [SCREENSHOT_ARGUMENT]: _withheld, ...properties } = (definition.parameters.properties ?? {}) as Record<string, unknown>;
      return {
        ...definition,
        description: "Take a PNG screenshot of the whole screen (or of one `app` or `window_id`). The result names the file: look at it with `read`.",
        parameters: { ...definition.parameters, properties },
      };
    });
}

/** Um argumento como o shell o leria, para a trava ver o `desktop_launch` como ve um comando. */
const quoted = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/** O programa que o `desktop_launch` abre passa pela mesma trava de comando destrutivo do `bash`. */
function launchViolation(params: Record<string, unknown>, cwd: string): string | undefined {
  const args = Array.isArray(params.args) ? params.args : [];
  return evaluateBashCommand([params.app, ...args].map((word) => quoted(String(word ?? ""))).join(" "), cwd)?.reason;
}

/**
 * As ferramentas `desktop_*` de uma execucao: cada uma repassa a chamada ao `agent-desktop mcp` dela. Todas pedem a posse da tela. O
 * print vai para um arquivo do projeto, ao lado dos do navegador, e o modelo o ve com `read`: a imagem nao viaja duas vezes nem entra
 * no diario da chamada.
 */
export function createDesktopTools(
  definitions: readonly DesktopToolDefinition[],
  desktop: (signal?: AbortSignal) => Promise<AgentDesktopProcess>,
  spill: OutputSpill,
  folder: string,
): BoxTool[] {
  return definitions.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
    screen: true,
    async execute(_toolCallId, raw, signal) {
      const params = { ...((raw ?? {}) as Record<string, unknown>) };
      let shot: string | undefined;
      if (name === "desktop_launch") {
        const refused = launchViolation(params, folder);
        if (refused) throw new Error(refused);
      }
      if (name === "desktop_screenshot") {
        // Sem app nem janela, o alvo e a tela inteira, e nao a janela em foco.
        if (params.app === undefined && params.window_id === undefined && params.screen === undefined) params.screen = 0;
        shot = join(BROWSER_FOLDER, `screen-${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.png`);
        await mkdir(join(folder, BROWSER_FOLDER), { recursive: true });
        params[SCREENSHOT_ARGUMENT] = join(folder, shot);
      }
      const result = await (await desktop(signal)).call(name, params, signal);
      const content = [];
      for (const block of result.content) content.push({ type: "text" as const, text: await cappedText(block.text, spill, "desktop") });
      if (result.isError) throw new Error(content.map((block) => block.text).join("\n") || `The tool ${name} failed`);
      return { content: shot ? [{ type: "text", text: `Screenshot saved to \`${shot}\`. Look at it with \`read\` (it shows the image).` }] : content };
    },
  }));
}
