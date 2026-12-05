#!/usr/bin/env sh
# The publish path: build, pack every publishable package, upload those exact
# tarballs. Called by changesets/action (`pnpm run release`) on every push to
# main, and by hand for a recovery publish.
#
#   PROVENANCE=1  attach provenance (the release workflow sets it)
#   DRY_RUN=1     pack and have the registry rehearse the upload
#
# `pnpm publish <tarball>` uploads the packed bytes with no repack, and
# implements npm trusted publishing (OIDC) itself, so no token is read. npm
# itself refuses to run in this workspace: devEngines names pnpm with
# `onFail: "error"`.
#
# A version already on the registry is skipped, which makes a push that
# versioned nothing a no-op rather than a failed publish. The probe's failure
# for any other reason falls through to the publish, which then errors loudly.
#
# `changeset git-tag` runs last, and only after every upload succeeded, so the
# tags never claim a release that did not land.
set -eu

root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

out="$root/.pack"
rm -rf "$out"
mkdir -p "$out"
trap 'rm -rf "$out"' EXIT

prov=''
[ "${PROVENANCE:-0}" = "1" ] && prov='--provenance'
dry=''
[ "${DRY_RUN:-0}" = "1" ] && dry='--dry-run'

pnpm build

# The publishable set: not private and not ignored by changesets.
# shellcheck disable=SC2016 # the JavaScript is single-quoted so the shell leaves its backticks and ${} alone
node -e '
const { readFileSync, readdirSync } = require("node:fs");
const ignored = new Set(JSON.parse(readFileSync(".changeset/config.json", "utf8")).ignore ?? []);
for (const dir of readdirSync("packages").sort()) {
	let m;
	try { m = JSON.parse(readFileSync(`packages/${dir}/package.json`, "utf8")); } catch { continue; }
	if (m.private !== true && m.name !== undefined && !ignored.has(m.name)) console.log(m.name);
}' |
	while IFS= read -r pkg; do
		[ -n "$pkg" ] || continue
		pnpm --filter "$pkg" pack --pack-destination "$out" >/dev/null
	done

count=$(find "$out" -name '*.tgz' | grep -c . || true)
[ "$count" -gt 0 ] || {
	echo "release: nothing packed" >&2
	exit 2
}

published=0
skipped=0
failed=''
for tgz in "$out"/*.tgz; do
	# The tarball says what it is; its filename flattens the scope.
	meta=$(tar -xzOf "$tgz" package/package.json)
	name=$(printf '%s' "$meta" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).name')
	version=$(printf '%s' "$meta" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).version')

	if pnpm view "$name@$version" version >/dev/null 2>&1; then
		echo "release: $name@$version is already on the registry, skipping"
		skipped=$((skipped + 1))
		continue
	fi

	# shellcheck disable=SC2086
	if pnpm publish "$tgz" --access public --tag latest --no-git-checks $prov $dry; then
		published=$((published + 1))
	else
		failed="$failed $name"
	fi
done

echo "release: $published published, $skipped already on the registry (of $count packed)"

if [ -n "$failed" ]; then
	echo "release: failed to publish:$failed" >&2
	exit 1
fi

if [ "$published" -gt 0 ] && [ -z "$dry" ]; then
	pnpm exec changeset git-tag
fi
