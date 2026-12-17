import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import {
	arrayElementExpression,
	identifierName,
	isStaticStringLiteral,
	isTypeScript,
	staticStringArrayArgument,
} from "../internal/ast.ts";

/** Prefers `Record<K, V>` for small static string-keyed Set/Map literals. */
export const preferRecordForStaticSetMap = defineRule({
	query: ast("JS_NEW_EXPRESSION"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		const collection = identifierName(node.callee);
		if (collection !== "Set" && collection !== "Map") return;
		const array = staticStringArrayArgument(node);
		if (!array || array.elements.length === 0) return;
		if (collection === "Set") {
			const allStrings = array.elements.every(element => {
				const value = arrayElementExpression(element);
				return value !== undefined && isStaticStringLiteral(value);
			});
			if (!allStrings) return;
		} else {
			const allEntries = array.elements.every(element => {
				const pair = arrayElementExpression(element);
				if (pair?.kind !== "JS_ARRAY_EXPRESSION" || pair.elements.length !== 2) return false;
				const key = arrayElementExpression(pair.elements[0]);
				const value = arrayElementExpression(pair.elements[1]);
				return key !== undefined && value !== undefined && isStaticStringLiteral(key);
			});
			if (!allEntries) return;
		}
		registerDiagnostic(
			node,
			"warning",
			"Prefer `Record<K, V>` for small static string-keyed lookup tables; use `Set`/`Map` only for dynamic membership, non-string keys, runtime insertion/deletion, `.size`/iteration APIs, or stable insertion order.",
		);
	},
});
