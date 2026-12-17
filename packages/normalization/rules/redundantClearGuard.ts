import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript, redundantClearCall } from "../internal/ast.ts";

/** Rejects truthiness/nullish guards around timer clear no-ops. */
export const redundantClearGuard = defineRule({
	query: ast("JS_IF_STATEMENT"),
	run(node, context) {
		if (!isTypeScript(context) && context.sourceType.language.kind !== "javascript") return;
		if (node.elseClause) return;
		if (!redundantClearCall(node.test, node.consequent)) return;
		registerDiagnostic(
			node,
			"warning",
			"Do not guard `clearTimeout`/`clearInterval`/`clearImmediate` with a truthiness or null/undefined check — they accept `null`/`undefined` and no-op. Keep the guard only if the block does more than clear.",
		);
	},
});
