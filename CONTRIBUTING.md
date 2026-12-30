# Contributing to OpenGenerate

Thank you for your interest in contributing! OpenGenerate is built to be approachable, portable, and long-term maintainable.

## Development Setup

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm lint
```

## Non-Negotiable Engineering Rules

1. **Keep `packages/core` runtime-agnostic.**
   - Do not import Node built-ins (`node:*`) or use globals missing from Telegram Serverless (`setTimeout`, `URL`, `Buffer`, `process`, global `fetch`, `AbortController`, `atob`/`btoa`).
   - `pnpm typecheck` and `packages/tgcloud/test/tgcloud-sandbox.test.ts` enforce this automatically.
2. **Never edit a released migration.**
   - Add a new entry to `packages/core/src/storage/migrations.ts` using only foldable operations (`createTable`, `addColumn`, `createIndex`).
   - Do not use foreign keys (forbidden on Telegram Serverless) or multi-statement transactions for invariants (keep every invariant atomic in one SQL statement).
3. **Edit-in-place Telegram UI.**
   - Always route interactive UI updates through `PanelManager` so users are not flooded with messages.
4. **Never log secrets.**
   - Always use the injected `Logger` (which redacts sensitive keys and Telegram bot tokens) and store third-party keys encrypted via `SecretBox` with tenant-bound AAD.
5. **Authorization belongs in domain/handler code, not only in hidden buttons.**
   - Never trust `callback_data` alone; always re-verify role and resource ownership before executing an action.

## Pull Request Checklist

- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes
- [ ] `pnpm test` passes (including the stripped-isolate portability guard)
- [ ] `pnpm build` succeeds for both `node` and `tgcloud`
- [ ] New behavior is covered by tests
