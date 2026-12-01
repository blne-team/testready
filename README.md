# TestReady

TestReady is a standalone project for exam practice, worked explanations, and AI tutoring across exam categories. The starter includes a Vue exam catalog and a Cloudflare Worker API backed by D1. The first catalog entry is Red Seal Construction Electrician. Exams from other categories can be added as data.

## Local development

Use Node.js 24.12 or later and pnpm 12.

```sh
pnpm install --frozen-lockfile
pnpm run db:migrate
pnpm run dev --host 0.0.0.0
```

Open the URL printed by Vite. `GET /api/exams` returns the exam catalog. Local D1 persists under `.wrangler/`. Re-run `pnpm run db:migrate` after adding or pulling migrations.

```sh
pnpm run type-check
pnpm run build
```

## Layout

- `src/` contains the Vue interface.
- `server/` contains the Cloudflare Worker.
- `shared/` contains the API types used by the UI and Worker.
- `migrations/` contains the D1 schema and the initial catalog entry.

The Wrangler configuration uses a placeholder D1 ID for local development. Provision a D1 database and replace the placeholder before deploying. The starter includes exam metadata only. Practice sessions, explanations, and tutoring are future work.
