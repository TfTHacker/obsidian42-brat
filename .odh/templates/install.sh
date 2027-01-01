#!/usr/bin/env bash
# Install or run the Obsidian dev harness inside a plugin repository.
#
#   curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/main/install.sh | bash -s -- init --apply
#   curl -fsSL .../install.sh | bash -s -- audit
#
# Nothing is published to npm. This script downloads the repository tarball for a
# tag or branch, then runs the harness from that copy. Arguments after `--` go to
# the harness unchanged; with no arguments it runs `init --apply`.
#
# Environment:
#   ODH_REF    tag or branch to fetch           (default: main)
#   ODH_REPO   owner/name on GitHub             (default: johannrichard/obsidian-dev-harness)
#   ODH_DIR    repo root to install into         (default: git top level, else $PWD)
set -euo pipefail

REF="${ODH_REF:-main}"
REPO="${ODH_REPO:-johannrichard/obsidian-dev-harness}"

die() { printf 'odh install: %s\n' "$1" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || die "curl is required"
command -v tar  >/dev/null 2>&1 || die "tar is required"
command -v node >/dev/null 2>&1 || die "node 20+ is required"

if [ -n "${ODH_DIR:-}" ]; then
	TARGET="$ODH_DIR"
elif ROOT=$(git rev-parse --show-toplevel 2>/dev/null); then
	TARGET="$ROOT"
else
	TARGET="$PWD"
fi

[ -f "$TARGET/package.json" ] || die "no package.json in $TARGET — run this inside a plugin repository"

NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || die "node 20+ is required, found $(node -v)"

TMPDIR_ODH=$(mktemp -d "${TMPDIR:-/tmp}/odh-install.XXXXXX")
trap 'rm -rf "$TMPDIR_ODH"' EXIT

URL_BASE="https://codeload.github.com/${REPO}/tar.gz/refs"
printf 'odh install: fetching %s@%s\n' "${REPO}" "${REF}"
# Tags and branches live under different refs; try the tag first, since a pinned
# version is what a repository should vendor.
if ! curl -fsSL "${URL_BASE}/tags/${REF}" -o "$TMPDIR_ODH/src.tgz" 2>/dev/null; then
	if ! curl -fsSL "${URL_BASE}/heads/${REF}" -o "$TMPDIR_ODH/src.tgz" 2>/dev/null; then
		die "could not download ${REPO}@${REF} — check the ref name and your network"
	fi
fi
tar -xzf "$TMPDIR_ODH/src.tgz" -C "$TMPDIR_ODH" || die "could not unpack the archive"

SRC=$(find "$TMPDIR_ODH" -maxdepth 1 -type d -name 'obsidian-dev-harness-*' | head -n 1)
[ -n "$SRC" ] || die "unexpected archive layout"
[ -f "$SRC/scripts/harness.mjs" ] || die "archive has no scripts/harness.mjs"

cd "$TARGET"
if [ "$#" -eq 0 ]; then
	set -- init --apply
fi

exec node "$SRC/scripts/harness.mjs" "$@"
