import { ast, defineRule, registerDiagnostic } from "@biomejs/runtime/plugin";
import { isTypeScript } from "../internal/ast.ts";

/** Rejects `import("pkg").Type` and `typeof import("pkg")` in type positions. */
export const noInlineImportType = defineRule({
	query: ast("TS_IMPORT_TYPE"),
	run(node, context) {
		if (!isTypeScript(context)) return;
		registerDiagnostic(
			node,
			"warning",
			"Use top-level `import type` instead of inline `import(...).Type` in type positions. Ambient `.d.ts` globals and generated files are exceptions.",
		);
	},
});
