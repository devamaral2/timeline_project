import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";

/** Rejects real timers in `*.test.ts`; drive time with fake timers or events. */
export const noTestTimers = defineRule({
	query: ast("JS_CALL_EXPRESSION"),
	run(node, context) {
		if (!context.filePath.endsWith(".test.ts")) return;
		const callee = node.callee?.text.replace(/\s+/g, "");
		const usesRealTimer =
			callee === "setTimeout" ||
			callee === "setInterval" ||
			callee === "Bun.sleep" ||
			callee?.endsWith(".setTimeout") === true ||
			callee?.endsWith(".setInterval") === true;
		if (!usesRealTimer) return;
		registerDiagnostic(
			node,
			"warning",
			"Do not use real timers in tests — drive time deterministically with `vi.useFakeTimers()`/`vi.advanceTimersByTime()`, or await the promise/event that signals completion.",
		);
	},
});
