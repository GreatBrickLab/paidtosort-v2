#!/usr/bin/env bash
# Installs the pinned gitleaks release for CI: tarball pinned by version and SHA-256 (checked before every use, cached or not),
# downloaded with 3 tries and backoff (5 s, then 15 s) so one flaky release download (HTTP 618 twice on Nov 30 2026) doesn't kill the job.
# Any download or checksum failure exits non-zero: the job fails, gitleaks is never skipped.
# Usage: install-gitleaks.sh <dir>   (env: GITLEAKS_VERSION, GITLEAKS_SHA256; optional GITLEAKS_BASE_URL for testing)
set -euo pipefail
dir="${1:?usage: install-gitleaks.sh <dir>}"
: "${GITLEAKS_VERSION:?}" "${GITLEAKS_SHA256:?}"
base="${GITLEAKS_BASE_URL:-https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}}"
name="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
mkdir -p "$dir"
tgz="$dir/$name"
verify() { echo "${GITLEAKS_SHA256}  $tgz" | sha256sum -c --status -; }

if [ -f "$tgz" ] && verify; then
  echo "gitleaks ${GITLEAKS_VERSION}: cached tarball, SHA-256 verified"
else
  rm -f "$tgz"
  ok=0
  for try in 1 2 3; do
    if curl -sSfL --connect-timeout 20 --max-time 180 -o "$tgz.part" "$base/$name"; then ok=1; break; fi
    rm -f "$tgz.part"
    if [ "$try" -lt 3 ]; then wait=$((5 * 3 ** (try - 1))); echo "gitleaks download try $try failed; retrying in ${wait}s" >&2; sleep "$wait"; fi
  done
  [ "$ok" = 1 ] || { echo "::error::gitleaks ${GITLEAKS_VERSION} download failed after 3 tries" >&2; exit 1; }
  mv "$tgz.part" "$tgz"
  verify || { rm -f "$tgz"; echo "::error::gitleaks ${GITLEAKS_VERSION} SHA-256 mismatch: refusing to run it" >&2; exit 1; }
  echo "gitleaks ${GITLEAKS_VERSION}: downloaded, SHA-256 verified"
fi
tar -xzf "$tgz" -C "$dir" gitleaks
"$dir/gitleaks" version
