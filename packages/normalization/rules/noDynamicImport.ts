import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript, unwrapParens } from "../internal/ast.ts";

/** Rejects `await import()` unless dynamic loading is genuinely required. */
export const noDynamicImport = defineRule({
	query: ast("JS_AWAIT_EXPRESSION"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		const argument = unwrapParens(node.argument);
		if (argument?.kind !== "JS_IMPORT_CALL_EXPRESSION") return;
		registerDiagnostic(
			argument,
			"warning",
			"Do not use `await import()` — use static imports unless dynamic loading is unavoidable. If truly runtime-selected, add a comment naming why a static import cannot work.",
		);
	},
});
