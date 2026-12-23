/** Os desenhos do web (logos e ícones dos agentes) que o app Android repete, e o resumo deles para os testes. */
import { createHash } from "node:crypto";
import { AGENT_ICON_BODIES } from "../../apps/web/src/components/marks/agent-icons.data";
import { BRAND_MARK_BODIES } from "../../apps/web/src/components/marks/brand-marks.data";

export { AGENT_ICON_BODIES, BRAND_MARK_BODIES };

export function marksSourceHash(): string {
  return createHash("sha256").update(JSON.stringify([AGENT_ICON_BODIES, BRAND_MARK_BODIES])).digest("hex");
}
