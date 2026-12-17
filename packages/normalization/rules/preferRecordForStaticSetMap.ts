import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import type { AnyJsAstNode, AnyJsIdentifierReference } from "@biomejs/runtime/plugin";
import {
	arrayElementExpression,
	identifierName,
	isStaticStringLiteral,
	isTypeScript,
	staticStringArrayArgument,
} from "../internal/ast.ts";

const DYNAMIC_COLLECTION_MEMBERS: Record<string, true> = {
	add: true,
	set: true,
	delete: true,
	clear: true,
	size: true,
	values: true,
	keys: true,
	entries: true,
	forEach: true,
};

function hasDynamicCollectionUse(reference: AnyJsIdentifierReference): boolean {
	let current: AnyJsAstNode | undefined = reference.parent;
	while (current) {
		if (current.kind === "JS_FOR_OF_STATEMENT" || current.kind === "JS_SPREAD") return true;
		if (current.kind === "JS_NEW_EXPRESSION") {
			const ctor = current.callee?.text.replace(/\s+/g, "");
			if (ctor === "Set" || ctor === "Map") return true;
		}
		if (current.kind === "JS_CALL_EXPRESSION") {
			const callee = current.callee?.text.replace(/\s+/g, "");
			if (callee === "Array.from" || callee === "Object.fromEntries") return true;
		}
		if (current.kind === "JS_STATIC_MEMBER_EXPRESSION") {
			if (DYNAMIC_COLLECTION_MEMBERS[current.member?.text.trim() ?? ""] === true) return true;
			break;
		}
		if (current.kind === "JS_COMPUTED_MEMBER_EXPRESSION") {
			const member = current.member?.text.trim().replace(/^["']|["']$/g, "") ?? "";
			if (DYNAMIC_COLLECTION_MEMBERS[member] === true || member.includes("Symbol.iterator")) return true;
			break;
		}
		current = current.parent;
	}
	return false;
}

/** Prefers `Record<K, V>` for small static string-keyed Set/Map literals. */
export const preferRecordForStaticSetMap = defineRule({
	query: ast("JS_NEW_EXPRESSION", { semantic: true }),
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
		const initializer = node.parent;
		const declarator = initializer?.kind === "JS_INITIALIZER_CLAUSE" ? initializer.parent : undefined;
		if (declarator?.kind === "JS_VARIABLE_DECLARATOR" && declarator.id?.kind === "JS_IDENTIFIER_BINDING") {
			const binding = context.model.asBinding(declarator.id);
			if (binding?.allReferences().some(reference => hasDynamicCollectionUse(reference.syntax()))) {
				return;
			}
		}
		registerDiagnostic(
			node,
			"warning",
			"Prefer `Record<K, V>` for small static string-keyed lookup tables; use `Set`/`Map` only for dynamic membership, non-string keys, runtime insertion/deletion, `.size`/iteration APIs, or stable insertion order.",
		);
	},
});
