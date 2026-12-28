#!/usr/bin/env bash
set -euo pipefail

# Shalom Tabernacle — Safe JSON Storage Restore Script
# Usage: ./scripts/restore-json.sh backups/shalom-json-YYYYMMDDTHHMMSSZ.tar.gz

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$ROOT_DIR/.data}"
ARCHIVE="${1:-}"

if [ -z "$ARCHIVE" ] || [ ! -f "$ARCHIVE" ]; then
  echo "Usage: $0 <path-to-backup.tar.gz>" >&2
  exit 1
fi

# Verify checksum if present
if [ -f "$ARCHIVE.sha256" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "$ARCHIVE.sha256"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c "$ARCHIVE.sha256"
  fi
fi

# Validate archive entries before extracting (no absolute paths or traversal)
if tar -tzf "$ARCHIVE" | grep -qE '(^/|(^|/)\.\.(/|$))'; then
  echo "Error: Archive contains unsafe paths; aborting restore." >&2
  exit 1
fi

mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR"

# Create pre-restore safety backup if live church-auth.json exists
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [ -f "$DATA_DIR/church-auth.json" ]; then
  SAFETY_DIR="$DATA_DIR/backups/pre-cli-restore-$STAMP"
  mkdir -p "$SAFETY_DIR"
  chmod 700 "$SAFETY_DIR"
  cp -p "$DATA_DIR"/*.json "$SAFETY_DIR/" 2>/dev/null || true
  chmod 600 "$SAFETY_DIR"/*.json 2>/dev/null || true
  echo "Safety backup created at: $SAFETY_DIR"
fi

# Extract into a temporary staging dir first, validate JSON, then atomically replace
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT
tar -xzf "$ARCHIVE" -C "$STAGE_DIR"

for f in "$STAGE_DIR"/*.json; do
  [ -f "$f" ] || continue
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$f"
done

for f in "$STAGE_DIR"/*.json; do
  [ -f "$f" ] || continue
  NAME="$(basename "$f")"
  cp "$f" "$DATA_DIR/$NAME.tmp"
  chmod 600 "$DATA_DIR/$NAME.tmp"
  mv "$DATA_DIR/$NAME.tmp" "$DATA_DIR/$NAME"
done

echo "Restore complete into $DATA_DIR"
echo "Note: Restart the Shalom Tabernacle server process to ensure clean reload."
