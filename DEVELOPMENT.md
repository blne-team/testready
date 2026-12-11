# Develop TestReady

This guide covers running TestReady on your machine, working with a full course, testing and customizing the site.
[AGENTS.md](AGENTS.md) describes the architecture and conventions, and [CONTRIBUTING.md](CONTRIBUTING.md) how to submit
changes.

## Run the local preview

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm preview:local
```

The command prints a one-time link for the preview learner and one for the preview owner. Open each link to create that
person's passkey (your device, browser or password manager stores it). After that, **Sign in** offers the passkeys and
signs you in as the person you choose: the learner saves and resumes practice, and the owner opens **Manager
workspace**. Sign out to switch accounts.

In a dev container, forward port 8790 to the same port on your machine and use the localhost URL, which browsers accept
for passkeys.

### Live reload

Run `pnpm dev:local` instead for live frontend updates with the same sign-in. Vite watches frontend changes and updates
the browser while the preview Worker and its in-memory data keep running. Restart the command to apply Worker or
database schema changes. Both commands use port 8790, so stop one with Ctrl+C before starting the other.

### Preview data

Both commands run the preview Workers against an in-memory D1 database seeded with the test fixture: a **Construction
Electrician** collection with a four-question practice set. Restarting clears your changes.

`--persist <dir>` keeps the database and stored files in `dir` between runs, and prints the one-time links again until
each person has a passkey.

### AI in the preview

Sign in as the preview owner and open **AI → Models** in the manager workspace. The preview accepts any HTTPS endpoint
by default. Add a key on that page, or set `AI_PROVIDER_KEYS` in the root `.env` to use server-side credentials, in the
same shape as the deployment secret ([Configure AI](DEPLOYMENT.md#configure-ai)). AI is unavailable until a model profile
is saved as the site default or assigned to the learner's group.

For speech, transcription and images, set `AI_CAPABILITIES` in the root `.env` and provide each secret named in its
`apiKeySecret` entries ([Speech, transcription and images](DEPLOYMENT.md#speech-transcription-and-images)).

### Sign-in providers in the preview

Until you add a provider, the preview offers passkeys only. To try Google or Microsoft sign-in, register a client with
the redirect URI `http://localhost:8790/api/v1/auth/provider/callback` and add it as the preview owner under **Site →
Sign-in** ([Sign-in with Google or Microsoft](DEPLOYMENT.md#sign-in-with-google-or-microsoft)).

## Develop with a course pack

To work with a full course, keep a course pack outside the repository, for example in the git-ignored
`.kb/course-309a/`, and pass its folder to either command:

```sh
pnpm preview:local --course .kb/course-309a
pnpm dev:local --course .kb/course-309a
```

A course pack holds one collection:

- `index.ts` exports `coursePack`: the collection, its practice sets, study materials and exams, in the shape
  [learning-pack.ts](workers/scripts/catalog/learning-pack.ts) defines.
- `learning.json` holds a learning authored on a site.

To export a learning into a pack:

1. Run the preview with `--persist <dir>`, then author and publish the learning.
2. Run `node workers/scripts/export-learning.mjs <d1 sqlite file> <learning id> <pack>/learning.json`. The database
   file is the `.sqlite` file under `<dir>/d1/miniflare-D1DatabaseObject/` other than `metadata.sqlite`.

The script refuses stored images, recordings and documents, which stay on the site that stored them. Deployments never
load a course pack.

## Test

| Check | Command |
| --- | --- |
| Worker/D1 integration tests (they sign in with a software passkey authenticator) | `pnpm --dir workers test` |
| Worker type check | `pnpm --dir workers typecheck` |
| Frontend type check | `pnpm --dir frontend run type-check` |
| Design-system guard | `pnpm --dir frontend run lint` |
| Unused files, exports and dependencies | `pnpm --dir frontend run check:unused` |
| Shared contract tests | `node --test packages/shared/tests/*.test.ts` |

`pnpm check` runs all of these and the type-checked frontend build. GitHub Actions runs it on every push to `main` and
every pull request ([checks.yml](.github/workflows/checks.yml)), and `scripts/deploy-cf.sh` runs it before it deploys.

## Release a version

Versions are Git tags such as `v0.2.0`. To release one, tag the commit on `main` and push the tag:

```sh
git tag v0.2.0
git push origin v0.2.0
```

[release.yml](.github/workflows/release.yml) runs the checks on the tagged commit, then publishes a GitHub Release that
lists the commits since the previous version tag. Releasing doesn't deploy: deploy the tagged commit with
`scripts/deploy-cf.sh` as [DEPLOYMENT.md](DEPLOYMENT.md#update-an-existing-environment) describes.

## Customize

| Change | Where |
| --- | --- |
| App name and logo path | [product.ts](frontend/src/app/product.ts) |
| Logo source | [testready.svg](assets/brand/testready.svg); update the browser logo and favicons in [frontend/public](frontend/public) |
| Interface text, one module per language | [i18n](frontend/src/i18n) |
| Privacy policy and terms, one folder per language | [policies](frontend/src/features/account/policies) |
| The test fixture the Worker tests and the local preview seed | [construction-electrician.ts](workers/scripts/catalog/construction-electrician.ts) |
| Languages offered to visitors, the default language and the content language | Manager workspace → **Site → Languages** (owner) |

To change a label, edit its key in every language module under `frontend/src/i18n`. English (`en.ts`) defines the keys,
and each other module is typed `Messages`, so the type check fails until every language translates a new or renamed key.
Keep placeholders such as `{n}` in translated values. The policies are translated for every language too, and listed in
the folder's `index.ts`. Review the policy templates for your deployment.

Edit these files and rebuild to ship the changes.
