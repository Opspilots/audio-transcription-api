# agenciaopspilot — Engineering Standards

> Reference for engineers and AI agents working in this repo.
> Last updated: 2026-04-14

---

## Quick Start (Local Dev)

```bash
# 1. Clone and install
git clone <repo-url> agenciaopspilot && cd agenciaopspilot
npm install

# 2. Set up environment
cp .env.example .env
# Edit .env — fill in JWT secrets at minimum

# 3. Start dev stack (API + PostgreSQL + Redis)
docker compose up -d db redis
npm run db:migrate
npm run dev

# 4. API is running at http://localhost:3000
curl http://localhost:3000/health
```

---

## Project Structure

```
agenciaopspilot/
├── apps/
│   └── api/                    # Express.js REST API (Node.js + TypeScript)
│       ├── src/
│       │   ├── config/         # App config, logger, Sentry, env validation
│       │   ├── middleware/     # Auth, error handler, rate limiter, health
│       │   ├── modules/        # Feature modules (auth, users, projects, tasks, reviews)
│       │   │   └── <module>/
│       │   │       ├── <module>.router.ts
│       │   │       ├── <module>.service.ts
│       │   │       ├── <module>.schema.ts   # Zod validation schemas
│       │   │       └── <module>.test.ts
│       │   ├── db/
│       │   │   ├── migrations/ # SQL migration files (sequential: 001_init.sql, ...)
│       │   │   └── seeds/      # Test seed data
│       │   └── workers/        # BullMQ job processors
│       └── tests/
│           ├── unit/           # Pure unit tests (no DB/Redis)
│           └── integration/    # Tests that hit real DB + Redis
├── packages/
│   └── types/                  # Shared TypeScript types (API contracts)
├── infra/
│   ├── docker-compose.yml       # Prod-style deployment (reference)
│   ├── nginx/                   # nginx config
│   └── postgres/                # DB init scripts
├── .github/
│   ├── workflows/
│   │   ├── ci.yml               # Lint → Test → Build on every PR
│   │   └── deploy.yml           # Deploy to staging/prod on merge
│   └── pull_request_template.md
├── docker-compose.yml           # Local dev stack
├── docker-compose.test.yml      # Integration test stack
└── CLAUDE.md                    # This file
```

---

## Code Style

- **Language:** TypeScript strict mode. No `any` without justification.
- **Formatter:** Prettier (`npm run format`) — enforced in CI.
- **Linter:** ESLint (`npm run lint`) — zero warnings in CI.
- **Naming:** camelCase for variables/functions, PascalCase for types/classes, UPPER_SNAKE for env vars.
- **Imports:** No barrel re-exports unless the module is public API. Use direct file imports.
- **Errors:** Never swallow errors silently. Either handle, rethrow, or pass to `next(err)`.
- **Secrets:** Never hardcode secrets. Always read from `process.env`. Fail fast if required env vars are missing.

---

## Module Pattern

Each feature module follows the same shape:

```
modules/<name>/
├── <name>.router.ts     # Express Router — wires HTTP paths to service calls
├── <name>.service.ts    # Business logic — no direct HTTP req/res here
├── <name>.schema.ts     # Zod schemas for request validation
└── <name>.test.ts       # Unit tests for the service
```

Routers validate input with Zod, then call the service. Services call the DB. Workers handle async jobs.

---

## Database

- **Migrations:** Sequential SQL files in `src/db/migrations/`. Name them `001_init.sql`, `002_add_index.sql`, etc. Always include a `-- down:` section.
- **Query style:** Parameterized queries via the `pg` driver. No string interpolation of user input.
- **Transactions:** Use `client.query('BEGIN')` / `COMMIT` / `ROLLBACK` for multi-step writes.
- **Run migrations:** `npm run db:migrate`

---

## Testing

```bash
npm run test:unit           # Unit tests only (fast, no DB)
npm run test:integration    # Integration tests (requires DB + Redis)
npm run test                # Both

# Or use Docker (recommended for CI parity):
npm run test:docker
```

**Rules:**
- Unit tests must not touch the database or Redis.
- Integration tests use a real DB and Redis (via docker-compose.test.yml).
- Every new endpoint needs at least one integration test.
- Every non-trivial service function needs a unit test.

---

## Branch & Commit Conventions

**Branch naming:**
```
feat/<short-description>     # new feature
fix/<short-description>      # bug fix
chore/<short-description>    # tooling, deps, CI
docs/<short-description>     # documentation only
```

**Commit messages** (Conventional Commits):
```
feat(auth): add refresh token rotation
fix(projects): handle null assignee in task list query
chore(ci): increase integration test timeout
```

**PR process:**
1. Branch from `develop` (or `main` for hotfixes)
2. Open PR → CI runs lint + tests automatically
3. At least one approval required to merge
4. Squash-merge into `develop`; merge commit into `main`

---

## CI/CD

### CI Pipeline (`.github/workflows/ci.yml`)

Runs on every push and PR:
1. ESLint — fails on any warning
2. TypeScript type check
3. Unit tests
4. Integration tests (with Postgres + Redis containers)
5. Docker build (on `main`/`develop` only)

**If CI fails:** fix the issue before requesting review. Do not `--no-verify`.

### Deploy Pipeline (`.github/workflows/deploy.yml`)

Triggered on merge to `main` (→ production) or `develop` (→ staging):
1. Build and push Docker image to GitHub Container Registry (GHCR)
2. SSH into VPS and run migrations + swap container
3. Health check — rolls back if `/health` returns non-200

**Required GitHub Secrets:**
| Secret | Description |
|--------|-------------|
| `VPS_HOST_PROD` | Production VPS hostname/IP |
| `VPS_HOST_STAGING` | Staging VPS hostname/IP |
| `VPS_SSH_KEY` | SSH private key for `deploy` user |

---

## Observability

- **Logging:** Winston — JSON format in production, pretty in dev. Use `logger.info/warn/error`, not `console.log`.
- **Error tracking:** Sentry — set `SENTRY_DSN` in `.env`. All unhandled errors are captured automatically.
- **Health endpoint:** `GET /health` — returns 200 if Postgres + Redis are reachable, 503 if degraded.
- **Metrics:** `GET /metrics` — basic Prometheus-compatible gauge metrics.

---

## Deployment Runbook

1. **Normal deploy:** Merge PR to `main` — GitHub Actions handles the rest.
2. **Hotfix:** Branch from `main` → fix → PR to `main` directly.
3. **Rollback:** Re-run the previous successful deploy workflow, or SSH to VPS and `docker pull <old-sha-tag> && docker compose up -d`.
4. **Migration rollback:** Connect to DB and run the `-- down:` SQL section from the migration file manually.

---

## Security Reminders

- All routes that are not `POST /auth/login` or `GET /health` require `Authorization: Bearer <jwt>`.
- Use `helmet()` middleware — already wired in `src/index.ts`.
- Validate all request bodies with Zod before passing to the service layer.
- Rate limiting is applied globally at the nginx layer and per-route in Express.
- Never log full request bodies in production (they may contain passwords).
