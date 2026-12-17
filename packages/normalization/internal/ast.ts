import type {
	AnyJsArrayElement,
	AnyJsExpression,
	AnyJsStatement,
	JsArrayExpression,
	JsCallExpression,
	JsComputedMemberExpression,
	JsIdentifierExpression,
	JsNewExpression,
	JsStaticMemberExpression,
	RuleContext,
} from "@biomejs/runtime/plugin";

const CLEAR_FUNCTIONS: Record<string, true> = {
	clearTimeout: true,
	clearInterval: true,
	clearImmediate: true,
};

export type GuardedExpression =
	| JsIdentifierExpression
	| JsStaticMemberExpression
	| JsComputedMemberExpression;

export function isTypeScript(context: RuleContext): boolean {
	return context.sourceType.language.kind === "typescript";
}

export function unwrapParens(expression: AnyJsExpression | undefined): AnyJsExpression | undefined {
	let current = expression;
	while (current?.kind === "JS_PARENTHESIZED_EXPRESSION") {
		current = current.expression;
	}
	return current;
}

export function unwrapValue(expression: AnyJsExpression | undefined): AnyJsExpression | undefined {
	let current = expression;
	while (current) {
		if (current.kind === "JS_PARENTHESIZED_EXPRESSION") {
			current = current.expression;
		} else if (current.kind === "TS_AS_EXPRESSION") {
			current = current.expression;
		} else if (current.kind === "TS_SATISFIES_EXPRESSION") {
			current = current.expression;
		} else {
			break;
		}
	}
	return current;
}

export function identifierName(expression: AnyJsExpression | undefined): string | undefined {
	const value = unwrapParens(expression);
	if (value?.kind === "JS_IDENTIFIER_EXPRESSION") return value.name?.text.trim();
	return undefined;
}

export function isStaticStringLiteral(expression: AnyJsExpression): boolean {
	if (expression.kind === "JS_STRING_LITERAL_EXPRESSION") return true;
	if (expression.kind === "JS_TEMPLATE_EXPRESSION") {
		return (
			expression.tag === undefined &&
			expression.elements.every(element => element.kind === "JS_TEMPLATE_CHUNK_ELEMENT")
		);
	}
	return false;
}

export function arrayElementExpression(element: AnyJsArrayElement): AnyJsExpression | undefined {
	if (element.kind === "JS_ARRAY_HOLE" || element.kind === "JS_SPREAD") return undefined;
	return unwrapValue(element);
}

export function functionParameterCount(expression: AnyJsExpression): number | undefined {
	if (expression.kind === "JS_ARROW_FUNCTION_EXPRESSION") {
		const parameters = expression.parameters;
		if (!parameters) return 0;
		if (parameters.kind === "JS_PARAMETERS") return parameters.items.length;
		return 1;
	}
	if (expression.kind === "JS_FUNCTION_EXPRESSION") return expression.parameters?.items.length ?? 0;
	return undefined;
}

export function isMemberExpression(expression: AnyJsExpression): boolean {
	return (
		expression.kind === "JS_STATIC_MEMBER_EXPRESSION" ||
		expression.kind === "JS_COMPUTED_MEMBER_EXPRESSION"
	);
}

export function isGuardedValue(expression: AnyJsExpression | undefined): expression is GuardedExpression {
	return (
		expression?.kind === "JS_IDENTIFIER_EXPRESSION" ||
		(expression !== undefined && isMemberExpression(expression))
	);
}

export function singleStatementBody(consequent: AnyJsStatement | undefined): AnyJsExpression | undefined {
	if (!consequent) return undefined;
	if (consequent.kind === "JS_EXPRESSION_STATEMENT") return consequent.expression;
	if (consequent.kind === "JS_BLOCK_STATEMENT") {
		if (consequent.statements.length !== 1) return undefined;
		const statement = consequent.statements[0];
		return statement?.kind === "JS_EXPRESSION_STATEMENT" ? statement.expression : undefined;
	}
	return undefined;
}

export function redundantClearCall(
	test: AnyJsExpression | undefined,
	consequent: AnyJsStatement | undefined,
): JsCallExpression | undefined {
	if (!test) return undefined;
	let guarded: AnyJsExpression | undefined;
	if (isGuardedValue(test)) {
		guarded = test;
	} else if (test.kind === "JS_BINARY_EXPRESSION") {
		const operator = test.operatorToken;
		if (operator !== "!==" && operator !== "!=") return undefined;
		const left = test.left;
		const right = test.right;
		if (!isGuardedValue(left) || !right) return undefined;
		const rightIsNull = right.kind === "JS_NULL_LITERAL_EXPRESSION";
		const rightIsUndefined =
			right.kind === "JS_IDENTIFIER_EXPRESSION" && right.name?.text.trim() === "undefined";
		if (!rightIsNull && !rightIsUndefined) return undefined;
		guarded = left;
	} else {
		return undefined;
	}
	const body = singleStatementBody(consequent);
	if (body?.kind !== "JS_CALL_EXPRESSION") return undefined;
	const callee = unwrapParens(body.callee);
	const calleeName = callee?.kind === "JS_IDENTIFIER_EXPRESSION" ? callee.name?.text.trim() : undefined;
	if (!calleeName || CLEAR_FUNCTIONS[calleeName] !== true) return undefined;
	const argument = body.arguments?.args[0];
	if (!argument || argument.kind === "JS_SPREAD") return undefined;
	if (argument.text.trim() !== guarded.text.trim()) return undefined;
	return body;
}

export function staticStringArrayArgument(node: JsNewExpression): JsArrayExpression | undefined {
	const argument = node.arguments?.args[0];
	if (!argument || argument.kind === "JS_SPREAD") return undefined;
	const value = unwrapValue(argument);
	return value?.kind === "JS_ARRAY_EXPRESSION" ? value : undefined;
}
