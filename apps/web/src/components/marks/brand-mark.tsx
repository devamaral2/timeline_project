"use client";

import { isMachineProviderId } from "@repo/contracts";
import { Monitor } from "lucide-react";
import { useId, type SVGProps } from "react";
import { BRAND_MARK_BODIES, type BrandMarkId } from "./brand-marks.data";
import styles from "./brand-mark.module.css";

export type { BrandMarkId };

/** A marca de quem atende por chave ou assinatura (o id do provedor no catálogo), quando o nome não é o mesmo. */
const PROVIDER_MARKS: Partial<Record<string, BrandMarkId>> = {
  claude_code: "claude",
  "opencode-go": "opencode",
  google: "gemini",
  xai: "grok",
  "vercel-ai-gateway": "vercel",
  moonshotai: "moonshot",
  "moonshotai-cn": "moonshot",
  "minimax-cn": "minimax",
  "ant-ling": "ling",
};

/** A marca de quem fez o modelo (a empresa das opções por empresa), quando não é a do provedor de mesmo id. */
const COMPANY_MARKS: Partial<Record<string, BrandMarkId>> = {
  anthropic: "claude",
  moonshotai: "moonshot-kimi",
  "z-ai": "zai",
  "aion-labs": "aion",
  thinkingmachines: "thinking",
  "prism-ml": "prism",
  meituan: "longcat",
};

/** Sem marca conhecida vale a genérica ("+"). */
export function providerMark(providerId: string): BrandMarkId {
  return PROVIDER_MARKS[providerId] ?? (Object.hasOwn(BRAND_MARK_BODIES, providerId) ? (providerId as BrandMarkId) : "mais");
}

export function companyMark(companyId: string): BrandMarkId {
  return COMPANY_MARKS[companyId] ?? providerMark(companyId);
}

/** Um logo num quadro quadrado. Quem o usa dá o nome acessível. */
export function BrandMark({ mark, size = 24, className, ...props }: { mark: BrandMarkId; size?: number } & Omit<SVGProps<SVGSVGElement>, "viewBox" | "children">) {
  // O mesmo logo aparece várias vezes na tela: cada cópia leva os próprios ids de gradiente e máscara.
  const unique = `-${useId().replace(/[^A-Za-z0-9]/g, "")}`;
  const { body, viewBox } = BRAND_MARK_BODIES[mark] as { body: string; viewBox?: string };
  return (
    <svg
      viewBox={viewBox ?? "0 0 24 24"}
      width={size}
      height={size}
      data-mark={mark}
      aria-hidden
      className={className ? `${styles.mark} ${className}` : styles.mark}
      {...props}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: desenho fixo do próprio app.
      dangerouslySetInnerHTML={{ __html: body.replaceAll("__ID", unique) }}
    />
  );
}

/** O logo de quem atende. Um computador da pessoa não tem marca: vale o ícone de computador. */
export function ProviderMark({ provider, size = 24 }: { provider: string; size?: number }) {
  if (isMachineProviderId(provider)) return <Monitor size={size} data-mark="computer" aria-hidden />;
  return <BrandMark mark={providerMark(provider)} size={size} />;
}
