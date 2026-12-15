#!/usr/bin/env bash
set -euo pipefail

root_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
app_config=${1:?Pass the path to the TestReady application Worker config}
site_config=${2:?Pass the path to the TestReady public Worker config}

# Release checks, the same that CI runs: nothing deploys unless every check of `pnpm check` passes (the contracts, the
# type checks, the module boundaries, the frontend guard and tests, unused code, licences, the build and the Worker tests).
pnpm --dir "$root_dir" check

"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$app_config"
"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$site_config"
