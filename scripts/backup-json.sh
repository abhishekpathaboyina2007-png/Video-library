#!/usr/bin/env bash
set -euo pipefail

# Shalom Tabernacle — Hardened JSON Storage Backup Script
# Archives .data/*.json with 0600 permissions + SHA-256 checksum and prunes old archives.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$ROOT_DIR/.data}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$BACKUP_DIR/shalom-json-$STAMP.tar.gz"

if [ ! -d "$DATA_DIR" ]; then
  echo "Error: DATA_DIR not found at $DATA_DIR" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

shopt -s nullglob
JSON_FILES=( "$DATA_DIR"/*.json )
shopt -u nullglob

if [ "${#JSON_FILES[@]}" -eq 0 ]; then
  echo "Error: No JSON data files found in $DATA_DIR" >&2
  exit 1
fi

BASE_NAMES=()
for f in "${JSON_FILES[@]}"; do
  BASE_NAMES+=( "$(basename "$f")" )
done

tar -czf "$ARCHIVE" -C "$DATA_DIR" "${BASE_NAMES[@]}"
chmod 600 "$ARCHIVE"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$ARCHIVE" > "$ARCHIVE.sha256"
  chmod 600 "$ARCHIVE.sha256"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$ARCHIVE" > "$ARCHIVE.sha256"
  chmod 600 "$ARCHIVE.sha256"
fi

# Note video directory inventory without duplicating large binary files
VIDEO_DIR="${PROTECTED_VIDEO_DIR:-$DATA_DIR/protected-videos}"
if [ -d "$VIDEO_DIR" ]; then
  VIDEO_COUNT="$(find "$VIDEO_DIR" -type f | wc -l | tr -d ' ')"
  echo "Protected videos present (back up separately): $VIDEO_COUNT file(s) in $VIDEO_DIR"
fi

# Prune archives older than KEEP_DAYS
if [[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] && [ "$KEEP_DAYS" -gt 0 ]; then
  find "$BACKUP_DIR" -maxdepth 1 -name "shalom-json-*.tar.gz*" -type f -mtime +"$KEEP_DAYS" -delete
fi

echo "Backup complete: $ARCHIVE"
