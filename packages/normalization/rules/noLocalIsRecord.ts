import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript } from "../internal/ast.ts";

const MESSAGE =
	"Never define `isRecord`: a `Record<string, unknown>` guard proves only object-ness, not fields. Parse once at the boundary with a schema, or narrow the properties used with `typeof`/`in`/`Array.isArray`. A standalone package may export one canonical guard.";

/** Rejects defining an `isRecord` type guard. */
export const noLocalIsRecord = defineRule({
	query: ast("JS_FUNCTION_DECLARATION", "JS_VARIABLE_DECLARATOR"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		if (node.kind === "JS_FUNCTION_DECLARATION") {
			if (node.id?.text.trim() === "isRecord") registerDiagnostic(node, "warning", MESSAGE);
			return;
		}
		if (node.id?.kind !== "JS_IDENTIFIER_BINDING" || node.id.text.trim() !== "isRecord") return;
		const initializer = node.initializer?.expression;
		if (
			initializer?.kind !== "JS_ARROW_FUNCTION_EXPRESSION" &&
			initializer?.kind !== "JS_FUNCTION_EXPRESSION"
		) {
			return;
		}
		registerDiagnostic(node, "warning", MESSAGE);
	},
});
