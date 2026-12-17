import { ast, defineRule, nodeKinds, registerDiagnostic } from "@biomejs/runtime/plugin";

const CALLS = nodeKinds("JS_CALL_EXPRESSION");

/** Rejects real timers in `*.test.ts`; drive time with fake timers or events. */
export const noTestTimers = defineRule({
	query: ast("JS_MODULE"),
	run(root, context) {
		if (!context.filePath.endsWith(".test.ts")) return;
		let fakeTimers = false;
		for (const call of root.descendants(CALLS)) {
			const callee = call.callee?.text.replace(/\s+/g, "");
			if (callee === "vi.useFakeTimers" || callee === "vi.useFakeTimersAsync") {
				fakeTimers = true;
				continue;
			}
			if (callee === "vi.useRealTimers") {
				fakeTimers = false;
				continue;
			}
			const usesFakeableTimer =
				callee === "setTimeout" ||
				callee === "setInterval" ||
				callee?.endsWith(".setTimeout") === true ||
				callee?.endsWith(".setInterval") === true;
			const usesUnfakedTimer = callee === "Bun.sleep";
			if (!usesFakeableTimer && !usesUnfakedTimer) continue;
			if (fakeTimers && usesFakeableTimer) continue;
			registerDiagnostic(
				call,
				"warning",
				"Do not use real timers in tests — drive time deterministically with `vi.useFakeTimers()`/`vi.advanceTimersByTime()`, or await the promise/event that signals completion.",
			);
		}
	},
});
