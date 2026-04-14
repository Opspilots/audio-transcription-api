# agenciaopspilot

**Agency Client Project Management Platform** — REST API built on Node.js + TypeScript + PostgreSQL.

## Stack

| Layer | Technology |
|-------|-----------|
| Runtime | Node.js 20 + TypeScript 5 |
| Framework | Express.js |
| Database | PostgreSQL 16 |
| Cache / Queue | Redis 7 + BullMQ |
| Auth | JWT (access + refresh tokens) |
| Validation | Zod |
| Testing | Vitest |
| CI/CD | GitHub Actions |
| Deployment | Docker + VPS |

## Getting Started

See [CLAUDE.md](./CLAUDE.md) for full engineering standards and local setup instructions.

```bash
cp .env.example .env
docker compose up -d db redis
npm install
npm run db:migrate
npm run dev
```

API available at `http://localhost:3000`. Health check: `GET /health`.

## Architecture

See [architecture spec](https://agenciaopspilot.paperclip.ing/OPS/issues/OPS-8#document-plan) for the full system design, data models, and API contracts.

## CI Status

- `main` → production deploy
- `develop` → staging deploy
- All PRs run lint + type-check + unit + integration tests
