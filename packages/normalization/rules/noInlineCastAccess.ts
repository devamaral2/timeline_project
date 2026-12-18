import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript, unwrapParens } from "../internal/ast.ts";

/** Rejects `(value as { ... }).prop` unchecked inline-shape member reads. */
export const noInlineCastAccess = defineRule({
	query: ast("JS_STATIC_MEMBER_EXPRESSION", "JS_COMPUTED_MEMBER_EXPRESSION"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		const object = unwrapParens(node.object);
		if (object?.kind !== "TS_AS_EXPRESSION" || object.ty?.kind !== "TS_OBJECT_TYPE") return;
		registerDiagnostic(
			object,
			"warning",
			"Do not assert an inline object type and immediately read a property — it trusts an unchecked shape. Parse with a schema at trust boundaries, narrow with `in`/`typeof`, or use a validated named type.",
		);
	},
});
