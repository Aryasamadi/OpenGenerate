# ADR 0001: Language, Modular Monolith, and Zero-Dependency Bot Core

## Context

OpenGenerate must run from one codebase on both self-hosted servers (Docker / VPS / Kubernetes) and Telegram Serverless (`tgcloud`), while remaining approachable to open-source contributors.

## Decision

1. **TypeScript** compiled to ESM, targeting Node.js 22 LTS on servers and bundled ES2022 modules on Telegram Serverless.
2. **Hexagonal modular monolith** (`packages/core` + thin runtime adapters `packages/node` and `packages/tgcloud`).
3. **Typed `BotApi` port over `@grammyjs/types` (types only)** instead of pulling a Node/Web-coupled bot framework runtime into `core`.

## Rationale

- Telegram Serverless executes only plain ES-module JavaScript in a V8 isolate with no Node built-ins, no `URL`, no `AbortController`, and no runtime npm packages. Python, Go, and Rust cannot run natively there without a second codebase or heavy Wasm glue.
- Keeping `packages/core` free of runtime bot-framework shims eliminates `URL`/`Headers`/`AbortController` polyfills, keeps the Serverless bundle tiny, and gives direct control over edit-in-place panel navigation and update deduplication.
- Horizontal scaling on self-hosted installs comes from running multiple Node worker processes against PostgreSQL (`FOR UPDATE SKIP LOCKED`), without the operational overhead of microservices.
