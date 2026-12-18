import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript } from "../internal/ast.ts";

// Rejects leaving deprecated shims behind after a refactor.
export const noDeprecatedLeftover = defineRule({
	query: ast(
		"JS_FUNCTION_DECLARATION",
		"JS_CLASS_DECLARATION",
		"JS_VARIABLE_STATEMENT",
		"JS_EXPORT",
		"TS_INTERFACE_DECLARATION",
		"TS_TYPE_ALIAS_DECLARATION",
		"TS_ENUM_DECLARATION",
		"JS_METHOD_CLASS_MEMBER",
		"JS_PROPERTY_CLASS_MEMBER",
		"JS_GETTER_CLASS_MEMBER",
		"JS_METHOD_OBJECT_MEMBER",
		"JS_PROPERTY_OBJECT_MEMBER",
		"JS_GETTER_OBJECT_MEMBER",
		"TS_DECLARE_FUNCTION_DECLARATION",
		"TS_MODULE_DECLARATION",
	),
	run(node, context) {
		if (!isTypeScript(context)) return;
		for (const comment of node.leadingTrivia()) {
			if (comment.isComment() && comment.text.startsWith("/**") && /@deprecated\b/.test(comment.text)) {
				registerDiagnostic(
					comment,
					"warning",
					"Do not leave a `@deprecated` shim behind after a refactor: update all call sites and remove the old API in the same change. Public package APIs with a migration window are exceptions.",
				);
			}
		}
	},
});
