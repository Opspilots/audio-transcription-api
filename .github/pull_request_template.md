## Summary

<!-- Describe what this PR does and why. Link the relevant issue. -->

Closes #<!-- issue number -->

## Changes

<!-- Bullet list of key changes -->

-
-

## Type of Change

- [ ] Bug fix (non-breaking)
- [ ] New feature (non-breaking)
- [ ] Breaking change (requires migration or config update)
- [ ] Refactor / internal improvement
- [ ] Documentation update
- [ ] CI/CD or tooling change

## Testing

- [ ] Unit tests added or updated
- [ ] Integration tests added or updated
- [ ] Manually tested locally with `docker-compose up`

## Database

- [ ] No database changes
- [ ] Migration included in `apps/api/src/db/migrations/`
- [ ] Migration is reversible (down migration provided)
- [ ] Seed data updated if required

## Deployment Notes

<!-- Anything the reviewer or deployer needs to know: env var changes, feature flags, rollout order, etc. -->

- [ ] No special deployment steps required
- [ ] New environment variable(s): `<!-- list them -->`
- [ ] Requires coordinated deploy with another service

## Checklist

- [ ] PR title follows convention: `type(scope): description` (e.g. `feat(auth): add refresh token rotation`)
- [ ] Code follows ESLint + Prettier rules (`npm run lint`)
- [ ] TypeScript compiles without errors (`npm run typecheck`)
- [ ] No sensitive data (keys, passwords, PII) committed
- [ ] CLAUDE.md updated if behaviour/setup changed
