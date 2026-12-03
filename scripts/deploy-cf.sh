#!/usr/bin/env bash
set -euo pipefail

root_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
app_config=${1:?Pass the path to the TestReady application Worker config}
site_config=${2:?Pass the path to the TestReady public Worker config}

pnpm --dir "$root_dir/frontend" run prebuild
pnpm --dir "$root_dir/frontend" run build-only
"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$app_config"
"$root_dir/workers/node_modules/.bin/wrangler" deploy --config "$site_config"
