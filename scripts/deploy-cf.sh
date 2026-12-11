#!/usr/bin/env bash
set -euo pipefail

root_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
app_config=${1:?Pass the path to the TestReady application Worker config}
site_config=${2:?Pass the path to the TestReady public Worker config}

# Release checks, the same that CI runs: nothing deploys unless the contracts, the Workers, the frontend design-system
# guard and unused-code check, and the type-checked frontend build all pass.
pnpm --dir "$root_dir" check

"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$app_config"
"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$site_config"
