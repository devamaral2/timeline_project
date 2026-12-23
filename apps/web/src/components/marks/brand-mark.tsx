"use client";

import { useId, type SVGProps } from "react";
import { BRAND_MARK_BODIES, type BrandMarkId } from "./brand-marks.data";

export type { BrandMarkId };

/** A marca de quem atende por chave ou assinatura: o id do provedor no catálogo. */
const PROVIDER_MARKS: Partial<Record<string, BrandMarkId>> = {
  anthropic: "anthropic",
  claude_code: "claude",
  openai: "openai",
  openrouter: "openrouter",
  opencode: "opencode",
  "opencode-go": "opencode",
  google: "gemini",
  xai: "grok",
  deepseek: "deepseek",
  mistral: "mistral",
  groq: "groq",
  cerebras: "cerebras",
  together: "together",
  fireworks: "fireworks",
  huggingface: "huggingface",
  baseten: "baseten",
  "vercel-ai-gateway": "vercel",
  nvidia: "nvidia",
  meta: "meta",
  moonshotai: "moonshot",
  "moonshotai-cn": "moonshot",
  minimax: "minimax",
  "minimax-cn": "minimax",
  xiaomi: "xiaomi",
  "ant-ling": "ling",
  radius: "radius",
};

/** A marca de quem fez o modelo (a empresa das opções por empresa). Sem entrada, vale a do provedor de mesmo id. */
const COMPANY_MARKS: Partial<Record<string, BrandMarkId>> = {
  anthropic: "claude",
  google: "gemini",
  xai: "grok",
  qwen: "qwen",
  moonshotai: "kimi",
  "z-ai": "zai",
  amazon: "amazon",
  cohere: "cohere",
  "aion-labs": "aion",
  sakana: "sakana",
  thinkingmachines: "thinking",
  bytedance: "bytedance",
  tencent: "tencent",
  upstage: "upstage",
  baidu: "baidu",
  liquid: "liquid",
  "prism-ml": "prism",
  recursive: "recursive",
  stepfun: "stepfun",
  elorian: "elorian",
  ibm: "ibm",
  kt: "kt",
  meituan: "longcat",
  motif: "motif",
  particle: "particle",
  perceptron: "perceptron",
  radixark: "radixark",
  reflection: "reflection",
  reka: "reka",
  relace: "relace",
  scaledown: "scaledown",
  typesafe: "typesafe",
};

/** Sem marca conhecida vale a genérica ("+"). */
export function providerMark(providerId: string): BrandMarkId {
  return PROVIDER_MARKS[providerId] ?? "mais";
}

export function companyMark(companyId: string): BrandMarkId {
  return COMPANY_MARKS[companyId] ?? providerMark(companyId);
}

/** Um logo num quadro quadrado. Quem o usa dá o nome acessível. */
export function BrandMark({ mark, size = 24, ...props }: { mark: BrandMarkId; size?: number } & Omit<SVGProps<SVGSVGElement>, "viewBox" | "children">) {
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
      {...props}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: desenho fixo do próprio app.
      dangerouslySetInnerHTML={{ __html: body.replaceAll("__ID", unique) }}
    />
  );
}
