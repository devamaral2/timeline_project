# @repo/normalization

Regras compartilhadas de normalização para TypeScript e Biome.

## Exports

- `@repo/normalization/configs/recommended` — configuração Biome compartilhada (via `biome-manifest.json`).
- `@repo/normalization/presets/recommended` — presets com as regras customizadas de lint (via `biome-manifest.json`).
- `@repo/normalization/tsconfig.base.json` — base TypeScript estrita para packages CJS/Node16.
- `@repo/normalization/tsconfig.esm.json` — base para projetos ESM/bundler, com `verbatimModuleSyntax`.

## Uso

`biome.json` na raiz:

```json
{
	"extends": ["@repo/normalization/configs/recommended"],
	"plugins": ["@repo/normalization/presets/recommended"]
}
```

`tsconfig.json` no package/app:

```json
{
	"extends": "@repo/normalization/tsconfig.base.json",
	"compilerOptions": {
		"module": "Node16",
		"moduleResolution": "Node16"
	}
}
```

Os pacotes/apps devem declarar `"@repo/normalization": "workspace:*"` em `devDependencies`.

## Regras

Biome nativas: `suspicious/noExplicitAny` (warn), `style/useImportType` (error) e
`complexity/noUselessCatchBinding` (warn).

Plugin TypeScript (`rules/`):

- `noInlineImportType`
- `noDynamicImport`
- `noDeprecatedLeftover`
- `noInlineCastAccess`
- `noLocalIsRecord`
- `noReturnType`
- `noTestTimers`
- `promiseWithResolvers`
- `redundantClearGuard`
- `preferRecordForStaticSetMap`

Requer Biome >= 2.6.11 para plugins JavaScript/TypeScript e `biome-manifest.json`.
