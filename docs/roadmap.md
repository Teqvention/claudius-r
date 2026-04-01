# User-Flow MVP Roadmap

## 1. System Overview

Maloum platform automation tool. Users purchase plan slots (Creator/Professional/Agency), add Maloum creator accounts, scrape leads from various sources, and run outreach campaigns (DMs + comments).

**Tech stack:** Next.js 16, tRPC v11, Better Auth, Drizzle ORM, PostgreSQL, shadcn/ui, Stripe, WebSocket (ws), Maloum SDK v2

**Architecture:**
```
Browser ──HTTP──► Next.js App Router ──► tRPC (queries/mutations)
       ──WS────► Custom server.ts ──► tRPC subscriptions
                                    ──► ProcessManager (in-memory)
                                    ──► MaloumClient (per account)
                                    ──► PostgreSQL (via Drizzle)
                                    ──► Stripe API
```

---

## 2. Database Schema

### `accounts` (creator Maloum accounts)
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | crypto.randomUUID() |
| userId | text FK→user.id | CASCADE delete |
| email | text | Maloum login email |
| maloumPassword | text | AES-256-GCM encrypted |
| maloumUserId | text | From SDK users.me() |
| name | text | Maloum username |
| avatarUrl | text? | Profile thumbnail URL |
| plan | enum(Creator,Professional,Agency) | Which slot type this uses |
| createdAt | timestamptz | |
| **UNIQUE** | (userId, email) | |

### `leads` (global shared pool)
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| maloumUserId | text UNIQUE | Platform user ID |
| username | text | |
| isCreator | boolean | |
| avatarUrl | text? | |
| createdAt | timestamptz | |

### `user_leads` (join: which users discovered which leads)
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| userId | text FK→user.id | CASCADE |
| leadId | text FK→leads.id | CASCADE |
| source | enum(discovery,follower,likes,creator,lists,manual) | |
| discoveredAt | timestamptz | |
| **UNIQUE** | (userId, leadId) | |

### `subscriptions`
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| userId | text FK→user.id | CASCADE |
| stripeCustomerId | text UNIQUE | |
| stripeSubscriptionId | text UNIQUE | |
| status | enum(incomplete,active,past_due,canceled) | |
| billing | enum(monthly,yearly) | |
| currentPeriodStart/End | timestamptz? | |
| cancelAtPeriodEnd | boolean | |

### `subscription_items`
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| subscriptionId | text FK→subscriptions.id | CASCADE |
| stripePriceId | text | |
| stripeSubscriptionItemId | text | |
| plan | planEnum | |
| quantity | integer | Slots purchased |
| **UNIQUE** | (subscriptionId, plan) | |

### `outreach_records`
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| accountId | text FK→accounts.id | |
| leadId | text FK→leads.id | |
| kind | enum(message,comment) | |
| content | text | |
| mediaIds | json string[] | |
| price | integer? | |
| status | enum(pending,sent,confirmed,failed) | |
| sentAt/createdAt | timestamptz | |

### `comment_templates`
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| accountId | text FK→accounts.id | CASCADE |
| content | text | |
| position | integer | For rotation order |
| **Plan limits** | Creator: 5, Pro: 15, Agency: 35 | |

### `process_state`
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| userId | text FK→user.id | |
| accountId | text FK→accounts.id | |
| type | enum(scraper,messenger,commentor) | |
| strategy | text? | Scraper strategy name |
| status | enum(running,stopping,stopped,error) | |
| config | jsonb | Strategy-specific params |
| stats | jsonb | Running counters |
| startedAt/stoppedAt | timestamptz | |

### `scraper_cursors`
| Column | Type | Notes |
|--------|------|-------|
| id | text PK | |
| accountId | text FK→accounts.id | CASCADE |
| strategyKey | text | |
| cursor | text? | Pagination cursor |
| **UNIQUE** | (accountId, strategyKey) | |

---

## 3. Payment System

### Stripe Products & Prices
- **Creator** — €29/mo, €313.20/yr (10% discount)
- **Professional** — €79/mo, €853.20/yr
- **Agency** — €199/mo, €2,149.20/yr

Per-unit pricing: quantity = number of slots. 6 Stripe Prices total (3 plans × 2 billing cycles).

### Env Vars
```
STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_CREATOR_MONTHLY, STRIPE_PRICE_CREATOR_YEARLY
STRIPE_PRICE_PROFESSIONAL_MONTHLY, STRIPE_PRICE_PROFESSIONAL_YEARLY
STRIPE_PRICE_AGENCY_MONTHLY, STRIPE_PRICE_AGENCY_YEARLY
MALOUM_ENCRYPTION_KEY (64-char hex for AES-256-GCM)
```

### Checkout Flow
1. User selects quantities on `/onboarding` → `subscription.createCheckout` mutation
2. Server creates Stripe Customer + Checkout Session → returns URL
3. Browser redirects to Stripe → success → `/bot/leads?checkout=success`
4. Webhook `checkout.session.completed` → creates `subscriptions` + `subscriptionItems`

### Onboarding Gate
Dashboard layout queries `subscription.current` — redirects to `/onboarding` if no active subscription. Payment routes remain accessible without subscription.

### Webhook Handler (`app/api/stripe/webhook/route.ts`)
- `checkout.session.completed` → create subscription records
- `customer.subscription.updated` → sync status, quantities, period dates
- `customer.subscription.deleted` → mark canceled
- `invoice.payment_failed` → mark past_due

---

## 4. Plan Feature Matrix

| Feature | Creator | Professional | Agency |
|---------|---------|-------------|--------|
| Messages/hour | 100 | 200 | 300 |
| ForYou Scraper | Yes | Yes | Yes |
| Follower Scraper | No | Yes | Yes |
| Creator Scraper | Yes | Yes | Yes |
| Likes Scraper | No | Yes | Yes |
| Lists Scraper | No | Yes | Yes |
| Comment writing | No | Yes | Yes |
| Message management | No | Yes | Yes |
| Comment rotation limit | 5 | 15 | 35 |

Enforced in `lib/stripe-config.ts`: `planSupportsScraper()`, `planSupportsOutreach()`, `PLAN_COMMENT_LIMIT`, `PLAN_MSG_RATE`.

---

## 5. tRPC Routers

All in `server/{domain}.ts`, merged via `server/router.ts` → `trpc/routers/_app.ts`.

### accounts (server/accounts.ts)
- `accounts.list` query — user's accounts
- `accounts.add` mutation — validate slot, encrypt password, verify via SDK, insert
- `accounts.remove` mutation — check no active process, delete
- `accounts.balance` query — per-plan total/used counts

### leads (server/leads.ts)
- `leads.list` query — paginated user leads (userLeads JOIN leads)
- `leads.add` mutation — SDK lookup → upsert global pool → link user
- `leads.remove` mutation — unlink from user only
- `leads.count` query — count of user's leads

### scraper (server/scraper.ts)
- `scraper.start` mutation — validate plan, enforce 1-per-user, create MaloumClient, start via ProcessManager
- `scraper.stop` mutation — signal ProcessManager stop
- `scraper.status` query — current scraper (in-memory first, DB fallback)
- `scraper.events` subscription — WS stream from EventBuffer with replay
- `scraper.metrics` query — totalLeads, usersScraped, newLeads, scrapeRate

### outreach (server/outreach.ts)
- `outreach.startMessenger` mutation — validate plan, create client, start via ProcessManager
- `outreach.startCommentor` mutation — same pattern
- `outreach.stop` mutation — signal stop
- `outreach.events` subscription — WS stream with replay
- `outreach.status` query — active processes per user/account

### commentTemplates (server/outreach.ts)
- `commentTemplates.list` query — ordered by position
- `commentTemplates.add` mutation — enforce plan limit
- `commentTemplates.remove` mutation — ownership chain validation
- `commentTemplates.reorder` mutation — update positions

### subscription (server/subscription.ts)
- `subscription.current` query — subscription + items with quantities
- `subscription.createCheckout` mutation → Stripe Checkout Session URL
- `subscription.createChangeSession` mutation → update Stripe items

### vault (server/vault.ts)
- `vault.folders` query — proxy SDK vault.folders()
- `vault.media` query — proxy SDK vault.media(folderId)

### profile (server/profile.ts)
- `profile.get/update/uploadAvatar/sessions/revokeSession/changePassword`

### indicators (server/indicators.ts)
- `indicators.active` query — { scraperActive, outreachActive, activeAccountIds[] }

---

## 6. Process Manager (`lib/process-manager/`)

### ProcessManager (singleton in tRPC context)
- `processes: Map<processId, { process, buffer }>` — all running processes
- `userScrapers: Map<userId, processId>` — enforces 1 scraper per user
- `startScraper()` / `startOutreach()` — create process, start async runner
- `stop()` — abort signal, state → stopping
- `subscribe()` — AsyncGenerator from EventBuffer

### EventBuffer (circular, max 500 events)
- `push()` → store + notify subscribers
- `subscribe()` → flush buffer then live events
- `close()` → complete all generators

### Reconnection Protocol
1. User leaves page → WS disconnects
2. Process + buffer continue server-side
3. User returns → new subscription → EventBuffer.subscribe() replays all buffered events

### Scraper Strategies (scraper-process.ts)
| Strategy | SDK Methods | Yields |
|----------|-------------|--------|
| discovery | feed.discovery() → post.createdBy | PostCreator users |
| follower | users.followers() | Follower users |
| creator | posts.byUser(username) → posts.likes(postId) | Post likers |
| likes | posts.mine() → posts.likes(postId) | Own post likers |
| lists | chatLists.list() → chatLists.members(listId) | Chat list members |

Each: upsert into global `leads`, insert into `userLeads`, emit lead/log/metric events.

### Outreach Strategies (outreach-process.ts)
- **Messenger**: iterate user leads, chats.create() → chats.sendText/sendMedia(), honor PLAN_MSG_RATE
- **Commentor**: iterate creator leads, posts.byUser() → posts.comment(), rotate through commentTemplates

### Concurrency
- 1 scraper per user across all accounts
- Multiple outreach per qualifying (Pro/Agency) account
- Creator plan: no outreach access

---

## 7. Metrics

### Scraper (4 slots)
1. **Total Leads** — userLeads count
2. **Users Scraped** — profiles examined (incl. duplicates)
3. **New Leads** — added to pool this session
4. **Scrape Rate** — leads/minute

### Outreach (4 slots)
1. **Total Leads** — pool size
2. **Sent** — messages/comments this session
3. **Remaining** — pool minus already contacted
4. **Send Rate** — per minute

---

## 8. UI Components

### New Components
- `StatusIndicator` — animated green dot (components/status-indicator.tsx)
- `AddLeadDialog` — username input, leads.add mutation
- `AddAccountDialog` — email/password/plan with upgrade flow
- `ManageCommentsDialog` — CRUD for comment rotation
- `useScraper` hook — shared state machine for all 5 scraper pages
- `useOutreach` hook — shared state machine for messenger/commentor

### Modified Components
- `ContentHeader` — real accounts from tRPC, plan gating, upgrade button
- `MainItems` (sidebar) — green dots via indicators.active query (5s poll)
- `SelectMedium` — fetches from vault.folders/vault.media, skeleton loading, video preload
- `MediaCard` — renders actual images/videos from URLs

### Pages Wired to tRPC
- All 5 scraper pages (via useScraper hook)
- Messenger + Commentor (via useOutreach hook)
- Leads page (leads.list, leads.count, AddLeadDialog)
- Accounts page (accounts.list, accounts.balance, AddAccountDialog)
- Profile page (profile.get/update/uploadAvatar/sessions/revokeSession/changePassword)
- Onboarding (subscription.createCheckout → Stripe redirect)
- Change Plan (subscription.current + subscription.createChangeSession)

### Stubs (not in MVP)
- `/settings/branding` — header only
- `/settings/data-retention` — header only

---

## 9. WebSocket Architecture

Custom `server.ts`: Node.js HTTP server + WebSocket server on same port.
- tRPC `applyWSSHandler` on `/api/trpc`
- CSRF: reject upgrades from unknown origins
- Keep-alive: 30s ping, 5s pong timeout
- Split link: HTTP for queries/mutations, WS for subscriptions only
- Graceful shutdown: SIGTERM → close all WS connections + HTTP server

Long-running processes persist in-memory via ProcessManager. WS disconnect doesn't stop them. Reconnect replays buffered events.

---

## 10. Environment Variables (Complete)

### Existing
```
DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL
RESEND_API, MALOUM_CF_KEY, MALOUM_EMAIL, MALOUM_PASSWORD
NEXT_PUBLIC_REGISTRATION_ENABLED, NEXT_PUBLIC_SKIP_EMAIL_VERIFICATION
PORT (default 3000)
```

### New (Required)
```
STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_CREATOR_MONTHLY, STRIPE_PRICE_CREATOR_YEARLY
STRIPE_PRICE_PROFESSIONAL_MONTHLY, STRIPE_PRICE_PROFESSIONAL_YEARLY
STRIPE_PRICE_AGENCY_MONTHLY, STRIPE_PRICE_AGENCY_YEARLY
MALOUM_ENCRYPTION_KEY (64-char hex, generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
```

---

## 11. File Map (New/Modified)

### New Files
```
lib/crypto.ts                          — AES-256-GCM encrypt/decrypt
lib/stripe.ts                         — Stripe client
lib/stripe-config.ts                   — prices, feature matrix, helpers
lib/uploads.ts                         — local avatar storage
lib/db/subscriptions-schema.ts         — subscriptions + subscription_items
lib/db/process-schema.ts               — process_state
lib/process-manager/index.ts           — barrel
lib/process-manager/types.ts           — ProcessEvent, RunningProcess, etc.
lib/process-manager/manager.ts         — ProcessManager singleton
lib/process-manager/event-buffer.ts    — circular buffer
lib/process-manager/scraper-process.ts — 5 scraper strategy runners
lib/process-manager/outreach-process.ts — messenger + commentor runners
server/accounts.ts                     — accounts router
server/leads.ts                        — leads router
server/scraper.ts                      — scraper router
server/outreach.ts                     — outreach + commentTemplates routers
server/subscription.ts                 — subscription router
server/vault.ts                        — vault proxy router
server/profile.ts                      — profile router
server/indicators.ts                   — indicators router
server/router.ts                       — barrel
app/api/stripe/webhook/route.ts        — Stripe webhook handler
components/status-indicator.tsx        — green dot
bot/leads/add-lead-dialog.tsx          — add lead dialog
bot/outreach/commentor/manage-comments-dialog.tsx
bot/outreach/use-outreach.ts           — shared outreach hook
bot/scraper/use-scraper.ts             — shared scraper hook
settings/accounts/add-account-dialog.tsx
```

### Modified Files
```
lib/db/accounts-schema.ts     — added userId, maloumPassword, maloumUserId
lib/db/leads-schema.ts        — global pool + user_leads join
lib/db/outreach-schema.ts     — added comment_templates
lib/db/schema.ts              — new exports
trpc/init.ts                  — processManager in context
trpc/routers/_app.ts           — all 9 routers
app/(dashboard)/layout.tsx     — onboarding gate
app/(dashboard)/bot/components/content-header.tsx — real accounts, plan gating
app/(payments)/components/plans.ts — real feature strings, removed mock subscription
app/(payments)/onboarding/page.tsx — Stripe checkout redirect
app/(payments)/change-plan/page.tsx — real subscription data
components/sidebar/sidebar.tsx — indicator keys
components/sidebar/main-items.tsx — green dots
All 5 scraper pages            — useScraper hook
Both outreach pages            — useOutreach hook
bot/leads/page.tsx             — tRPC queries
settings/accounts/page.tsx     — tRPC queries + balance
settings/profile/page.tsx      — tRPC queries + mutations
select-medium/index.tsx        — vault API integration
select-medium/media-card.tsx   — real image/video rendering
```

---

## 12. TODO / What's Missing

- [ ] Chart data source — charts currently render with `data={[]}`. Need to aggregate time-series data from processState or build from event stream
- [ ] Scraper cursor persistence — scraperCursors table exists but isn't used by strategy runners yet (they restart from scratch each run)
- [ ] Server restart recovery — processState rows marked as `error` on restart, no auto-resume
- [ ] S3 migration for avatars — currently local filesystem
- [ ] Branding settings page content
- [ ] Data retention settings page content
- [ ] Platform switcher (4Based disabled)
- [ ] Edit account dialog (only delete exists)
- [ ] Drizzle relations for domain tables (only auth tables have relations)
- [ ] Outreach remaining metric calculation (needs count of already-contacted leads)
- [ ] Creator dropdown green dots for individual active accounts (sidebar has group-level dots)
