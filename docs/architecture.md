# Architecture

`vip-integration` is a small TypeScript CLI. The design goal is that each piece is independently testable and free of framework glue, so the conformance logic and the scaffolding logic can be exercised without spawning the CLI.

## Layout

```
bin/vip-integration        Launcher shim: requires dist/cli.js and calls run()
src/
  cli.ts                   Commander wiring: defines `init` and `validate`
  commands/
    init.ts                `init` — lay down the Starter Kit, rewrite, report
    validate.ts            `validate` — run the checker, print a report, set exit code
  lib/
    colors.ts              Tiny ANSI helper (chalk-shaped, dependency-free)
    validate/
      validate.ts          Nine conformance checks (pure, fs-only)
      manifest.ts          Handoff-manifest (vip-manifest.yaml) validation
      manifest.schema.ts   JSON Schema: the manifest's fields and constraints
      manifest.fields.ts   Config field checks the schema can't express
      php-constants.ts     Lexer that finds the constants a PHP file defines
      report.ts            Human and JSON rendering of a report
    scaffold/
      scaffold.ts          The Starter Kit prefix rewrite (pure, fs-only)
__tests__/                 Jest tests for validate, report, and scaffold
```

## Command flow

**`init`** collects the vendor and integration names (flags or interactive prompt), and then prepares a boilerplate integration plugin from the `A8C_STARTER_KIT_SOURCE`.

**`validate [path]`** resolves the target directory, confirms it looks like an integration, runs `validateIntegration()`, prints the report (human or JSON), and sets `process.exitCode = 1` when the integration is not conformant.

## The conformance checker (`lib/validate`)

Checks if the integration meets the wpvip guidelines. All checks are **static** — they inspect files and config, never execute the integration. `validateIntegration(root)` builds a single `Context` (parsed `composer.json`, concatenated PHP/docs/workflow text, the detected config constant and entry file, and the parsed handoff manifest) and runs each rule against it, so the filesystem is read once. Rules return `pass` / `fail` / `warn` / `not_applicable`; only a `fail` breaks conformance. Two inherently non-static items (config-schema match, security review) are returned as human-review items.

One rule validates the **handoff manifest** (`vip-manifest.yaml`) — the single file a partner fills in so VIP can register and load the integration from the manifest alone. `manifest.ts` parses it and validates its shape against [`manifest.schema.ts`](../src/lib/validate/manifest.schema.ts), compiled with Ajv. That source owns the supported fields, validation keys, and type applicability; its generated [JSON Schema](vip-manifest.schema.json) exposes the same contract to editors. See [schema regeneration](testing.md#the-manifest-json-schema) when changing it.

The platform derives the config constant from the manifest slug; see [`derivedConfigConstant`](../src/lib/validate/manifest.schema.ts) for the derivation and the [generated schema](vip-manifest.schema.json) for manifest-version compatibility and the deprecated `runtime_config.constant_name` field. Rule 4 fails if the constant detected in PHP differs from the derived name, even when the detected name is documented. Detection ignores PHP comments while preserving quoted strings. The derived name is only an expectation, not evidence of a PHP reference: if none is detected, rules 4–6 return `not_applicable`, `configChecksSkipped` is true, and the report highlights the skipped checks. The exception is an integration with nothing to configure: when the manifest declares an empty `runtime_config.fields` and no constant is detected, rules 4–6 still return `not_applicable`, but `configChecksSkipped` is false and the report shows no warning.

The platform derives a second constant the same way, `VIP_<SLUG>_LOADED` (see [`derivedLoadedConstant`](../src/lib/validate/manifest.schema.ts)), and skips its own copy of the plugin when that constant is defined. The platform tests it with `defined()` right after it runs the plugin's entry file, so rule 1 reads that file only and fails when it defines no `VIP_*_LOADED` constant or one with a different name. A constant defined in a file the entry file loads is not seen. The check accepts a `define()` call whose name is a string literal or string literals joined with `.` (as the first argument or as `constant_name:`), anywhere in the file, and a `const` statement outside a class and outside a named namespace, where it would define `Namespace\NAME` instead. [`php-constants.ts`](../src/lib/validate/php-constants.ts) finds them with a small lexer that tells code apart from inline HTML, comments, strings and heredocs, so a `define()` that is commented out or written inside a string does not count. The check is skipped when the manifest has no slug to derive the name from.

After the schema passes, [`manifest.fields.ts`](../src/lib/validate/manifest.fields.ts) checks constraints that require interpreting a field's rules and values. A `pattern` is limited to syntax a linear-time engine like RE2 runs (no backreferences or lookarounds, at most 200 characters), because VIP runs it against customer input and a backtracking engine can hang on a crafted value. An enum's `value_labels` can only label the field's own `values`, and no two options can show the same text. These semantic checks fail conformance just like schema errors; editor validation alone does not replace them. Neither layer verifies external facts such as whether a URL resolves or a secret is real.

Beyond the schema and the field checks, the same rule adds two more. First, it **fails** while any field still holds the `MANIFEST_PLACEHOLDER` sentinel that `init` leaves in the partner-only fields (contact, docs URLs), so a partner cannot submit a half-filled scaffold — this is the only one of the two that blocks conformance. Second, it cross-checks the config keys the plugin declares (`Config::REQUIRED_FIELDS` / `SENSITIVE_FIELDS`) against the manifest's `runtime_config.fields` and **warns** (does not fail) when a field is missing from or mis-typed in the manifest. That cross-check is best-effort — the plugin's contract is read heuristically from the PHP source, so it can't be certain it matched the real `Config` class, which is exactly why a mismatch is a non-blocking prompt to verify rather than a hard failure. It is skipped for any plugin that declares neither array.

## The scaffolder (`lib/scaffold`)

It derives a prefix set (pascal / kebab / snake / squashed / upper forms) from the vendor and integration names and rewrites the example tokens (`ExampleVendor`, `example-integration`, `VIP_EXAMPLE_INTEGRATION`, ...) across the tree. `init` reports the slug-derived config constant described above so the partner knows which constant their plugin reads. Replacement uses PHP `strtr` semantics — longest match wins and a replacement is never re-scanned.

## Dependencies

Runtime: [`commander`](https://github.com/tj/commander.js) for argument parsing, [`js-yaml`](https://github.com/nodeca/js-yaml) to parse the handoff manifest, and [`ajv`](https://ajv.js.org/) to validate it against the manifest JSON Schema. Colors are a ~20-line ANSI helper rather than a dependency, which keeps the build a plain CommonJS `tsc` compile with no ESM-only packages. Dev: `typescript`, `jest`, and `ts-jest` for the build and tests, plus `eslint` with [`@automattic/eslint-plugin-wpvip`](https://github.com/Automattic/eslint-plugin-wpvip) and `wp-prettier` for lint/format — the same tooling as [Automattic/commands](https://github.com/Automattic/commands). The package manager is **pnpm** (pinned via `packageManager`).
