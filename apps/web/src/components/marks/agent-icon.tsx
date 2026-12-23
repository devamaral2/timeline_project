import type { SVGProps } from "react";
import { AGENT_ICON_BODIES, type AgentIconId } from "./agent-icons.data";

export type { AgentIconId };

/**
 * O ícone de um agente, da Conversa ou do Roteador, na cor do texto. Um id desconhecido vale como o robô. Os traços têm
 * `pathLength="1"`, para o desenho se refazer com `stroke-dasharray`.
 */
export function AgentIcon({ icon, size = 24, ...props }: { icon: AgentIconId; size?: number } & Omit<SVGProps<SVGSVGElement>, "viewBox" | "children">) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-icon={icon}
      aria-hidden
      {...props}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: desenho fixo do próprio app.
      dangerouslySetInnerHTML={{ __html: AGENT_ICON_BODIES[icon] ?? AGENT_ICON_BODIES.bot }}
    />
  );
}
