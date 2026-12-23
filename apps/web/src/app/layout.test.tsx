import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import RootLayout from "./layout";

vi.mock("next/font/local", () => ({ default: () => ({ variable: "font" }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nonce": "codigo-do-pedido" }) }));

type ScriptProps = { nonce?: string; dangerouslySetInnerHTML?: unknown; children?: ReactNode };

function inlineScripts(node: ReactNode): ScriptProps[] {
  if (Array.isArray(node)) return node.flatMap(inlineScripts);
  if (!isValidElement<ScriptProps>(node)) return [];
  return [...(node.type === "script" ? [node.props] : []), ...inlineScripts(node.props.children)];
}

describe("layout", () => {
  it("da ao script do tema o codigo que a regra de scripts do pedido libera", async () => {
    const scripts = inlineScripts(await RootLayout({ children: null }));

    expect(scripts.map((script) => script.nonce)).toEqual(["codigo-do-pedido"]);
  });
});
