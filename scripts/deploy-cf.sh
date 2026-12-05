#!/usr/bin/env bash
set -euo pipefail

root_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
app_config=${1:?Pass the path to the TestReady application Worker config}
site_config=${2:?Pass the path to the TestReady public Worker config}

# Release checks: nothing deploys unless the contracts, the Workers, the frontend design-system guard and unused-code
# check, and the type-checked frontend build all pass.
node --test "$root_dir"/packages/shared/tests/*.test.ts
pnpm --dir "$root_dir/workers" typecheck
pnpm --dir "$root_dir/workers" test
pnpm --dir "$root_dir/frontend" run lint
pnpm --dir "$root_dir/frontend" run check:unused
pnpm --dir "$root_dir/frontend" run prebuild
pnpm --dir "$root_dir/frontend" run build

"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$app_config"
"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$site_config"
