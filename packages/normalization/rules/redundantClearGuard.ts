import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript, redundantClearCall, unwrapParens } from "../internal/ast.ts";

/** Rejects truthiness/nullish guards around timer clear no-ops. */
export const redundantClearGuard = defineRule({
	query: ast("JS_IF_STATEMENT", { semantic: true }),
	run(node, context) {
		if (!isTypeScript(context) && context.sourceType.language.kind !== "javascript") return;
		if (node.elseClause) return;
		const call = redundantClearCall(node.test, node.consequent);
		if (!call) return;
		const callee = unwrapParens(call.callee);
		if (callee?.kind !== "JS_IDENTIFIER_EXPRESSION" || !callee.name) return;
		// A local binding named `clearTimeout` (parameter or function) does not inherit
		// the global timer API's no-op guarantee.
		if (context.model.binding(callee.name)) return;
		registerDiagnostic(
			node,
			"warning",
			"Do not guard `clearTimeout`/`clearInterval`/`clearImmediate` with a truthiness or null/undefined check — they accept `null`/`undefined` at runtime and no-op. Remove the guard (when the TypeScript type includes `null`, pass the handle as `x ?? undefined` instead). Keep the guard only if the block does more than clear.",
		);
	},
});
