import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import "./instrumentation-client";

const RealFunction = globalThis.Function;

afterEach(() => {
  globalThis.Function = RealFunction;
});

it("faz o zod do navegador nao tentar gerar codigo, que a regra de scripts bloqueia e avisa", () => {
  const generated = vi.fn();
  globalThis.Function = new Proxy(RealFunction, {
    construct(target, args) {
      generated();
      return Reflect.construct(target, args) as object;
    },
  });

  expect(z.object({ nome: z.string() }).parse({ nome: "a" })).toEqual({ nome: "a" });
  expect(generated).not.toHaveBeenCalled();
});
