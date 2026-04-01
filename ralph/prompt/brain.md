# user-flow

Next.js 16, tRPC v11, Better Auth, Drizzle ORM, shadcn/ui, PostgreSQL

## Commands
- pnpm typecheck — tsc --noEmit, run after changes
- pnpm test — run tests
- pnpm lint — eslint
- pnpm db:generate — generate migrations (run first)
- pnpm db:push — push schema (dev only)

## File placement
- Page component → next to page file
- Shared by siblings → nearest components/ (barrel if 3+)
- Cross-route → top-level components/
- DB table → lib/db/{domain}-schema.ts, re-export from lib/db/schema.ts
- tRPC router → server/{domain}/router.ts, merge into server/router.ts
- Shared type → lib/types/{domain}.ts, re-export from lib/types/index.ts

## Rules
- Fetch docs from .claude/docs/llms-index.md before using any stack library
- Vertical slices: features own pages, components, data-fetching
- Data: Page → tRPC → DB. No skipping layers
- Server = trust boundary. All validation/auth/persistence server-side
- HTTP for queries/mutations, WebSocket only for subscriptions
- Auth: auth() server-side, useSession() client-side, always protectedProcedure
- DB: Drizzle only, no raw SQL, no direct DB in components
- Errors: throw TRPCError with correct code, never return error objects
- Do not modify components/ui/ (shadcn primitives)
- No middleware.ts — Next.js 16 uses proxy.ts with proxy export
