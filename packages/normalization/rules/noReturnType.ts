import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript } from "../internal/ast.ts";

/** Rejects `ReturnType<typeof fn>` contracts. */
export const noReturnType = defineRule({
	query: ast("TS_REFERENCE_TYPE"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		const name = node.name?.text.replace(/\s+/g, "");
		if (name !== "ReturnType" || !node.typeArguments) return;
		registerDiagnostic(
			node,
			"warning",
			"Do not publish contracts through `ReturnType<typeof fn>` — export a named type from the module that owns the value and import that name at consumers.",
		);
	},
});
