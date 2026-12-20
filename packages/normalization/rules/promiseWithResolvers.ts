import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import {
	functionParameterCount,
	identifierName,
	isMemberExpression,
	isTypeScript,
	unwrapParens,
} from "../internal/ast.ts";

/** Prefers `Promise.withResolvers()` over `new Promise(executor)`. */
export const promiseWithResolvers = defineRule({
	query: ast("JS_NEW_EXPRESSION"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		if (identifierName(node.callee) !== "Promise") return;
		const executorArg = node.arguments?.args[0];
		if (!executorArg || executorArg.kind === "JS_SPREAD") return;
		const executor = unwrapParens(executorArg);
		if (!executor) return;
		const parameterCount = functionParameterCount(executor);
		const isFunctionReference = executor.kind === "JS_IDENTIFIER_EXPRESSION" || isMemberExpression(executor);
		if (parameterCount === undefined && !isFunctionReference) return;
		if (parameterCount === 0) return;
		registerDiagnostic(
			node,
			"warning",
			"Prefer `Promise.withResolvers()` over `new Promise((resolve, reject) => ...)` for linear control flow and typed resolvers. Constructor form is only needed when an API specifically requires an executor.",
		);
	},
});
