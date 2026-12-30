## Summary

Describe what this PR changes and why.

## Checklist

- [ ] `pnpm typecheck` passes (core isolate-strict + Node)
- [ ] `pnpm lint` passes
- [ ] `pnpm build` passes (Node + Telegram Serverless)
- [ ] `pnpm test` passes (including stripped-isolate portability guard)
- [ ] Any new migrations are append-only, FK-free, and dialect-neutral
- [ ] No secrets or credentials logged or exposed
