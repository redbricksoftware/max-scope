#!/usr/bin/env bash
set -euo pipefail

# release-mac.sh: Build, sign, notarize, staple, and verify Max-Scope for macOS.
#
# Usage:
#   scripts/release-mac.sh [--unsigned] [--universal] [--help]
#
# Signed mode (default):
#   - Expects a "Developer ID Application:" certificate in the login keychain
#     (override with MAC_SIGN_IDENTITY or CSC_NAME).
#   - Resolves App Store Connect API key credentials from:
#       1) APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER
#       2) BK_NOTARY_KEY, BK_NOTARY_KEY_ID, BK_NOTARY_ISSUER
#       3) ${NOTARY_ENV:-${BK_NOTARY_ENV:-$HOME/.private_keys/notary.env}}
#          (parsed strictly as data, never sourced; must be mode 0600, owned by user).
#   - Signs Max-Scope.app with hardened runtime + entitlements, notarizes & staples
#     the .app and final .dmg, verifies with codesign + spctl, and writes <dmg>.sha256.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

UNSIGNED=0
UNIVERSAL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --unsigned) UNSIGNED=1 ;;
    --universal) UNIVERSAL=1 ;;
    -h|--help)
      sed -n '3,18p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "release-mac: unknown option: $1" >&2
      exit 1
      ;;
  esac
  shift
done

ELECTRON_VITE="$REPO_ROOT/node_modules/.bin/electron-vite"
ELECTRON_BUILDER="$REPO_ROOT/node_modules/.bin/electron-builder"

if [ ! -x "$ELECTRON_VITE" ] || [ ! -x "$ELECTRON_BUILDER" ]; then
  echo "release-mac: missing local build tools; run pnpm install first." >&2
  exit 1
fi

VERSION="$(node -p "require('./package.json').version")"
ARCH_FLAG=""
if [ "$UNIVERSAL" -eq 1 ]; then
  ARCH_FLAG="--universal"
fi

get_file_mode() {
  stat -f %Lp "$1" 2>/dev/null || stat -c %a "$1" 2>/dev/null || echo "?"
}

check_private_file() {
  local label="$1"
  local file="$2"
  if [ ! -e "$file" ]; then
    echo "release-mac: $label does not exist: $file" >&2
    return 1
  fi
  if [ ! -f "$file" ]; then
    echo "release-mac: $label is not a regular file: $file" >&2
    return 1
  fi
  if [ ! -O "$file" ]; then
    echo "release-mac: $label must be owned by $(id -un): $file" >&2
    return 1
  fi
  local mode
  mode="$(get_file_mode "$file")"
  if [ "$mode" != "600" ]; then
    echo "release-mac: $label has mode $mode, must be 0600 (chmod 600 '$file')" >&2
    return 1
  fi
}

expand_tilde() {
  local p="$1"
  case "$p" in
    "~/"*) printf '%s/%s\n' "$HOME" "${p#~/}" ;;
    *) printf '%s\n' "$p" ;;
  esac
}

load_notary_env_file() {
  local file="$1"
  check_private_file "notary settings file" "$file" || return 1
  local line key val
  while IFS= read -r line || [ -n "$line" ]; do
    # Skip blank lines and comments
    if [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]]; then
      continue
    fi
    if [[ "$line" =~ ^[[:space:]]*([A-Z][A-Z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      val="${BASH_REMATCH[2]}"
      # Strip matching surrounding quotes if present
      if [[ "$val" =~ ^\"(.*)\"$ ]]; then
        val="${BASH_REMATCH[1]}"
      elif [[ "$val" =~ ^\'(.*)\'$ ]]; then
        val="${BASH_REMATCH[1]}"
      fi
      case "$key" in
        APPLE_API_KEY|BK_NOTARY_KEY)
          if [ -z "${API_KEY:-}" ]; then API_KEY="$val"; fi
          ;;
        APPLE_API_KEY_ID|BK_NOTARY_KEY_ID)
          if [ -z "${API_KEY_ID:-}" ]; then API_KEY_ID="$val"; fi
          ;;
        APPLE_API_ISSUER|BK_NOTARY_ISSUER)
          if [ -z "${API_ISSUER:-}" ]; then API_ISSUER="$val"; fi
          ;;
      esac
    fi
  done < "$file"
}

write_sha256() {
  local file="$1"
  local dir base hash
  dir="$(dirname "$file")"
  base="$(basename "$file")"
  hash="$(shasum -a 256 "$file" | awk '{print $1}')"
  printf '%s  %s\n' "$hash" "$base" > "$dir/$base.sha256"
  echo "release-mac: wrote $dir/$base.sha256"
}

if [ "$UNSIGNED" -eq 1 ]; then
  echo "release-mac: building unsigned macOS DMG (version $VERSION)..."
  CSC_IDENTITY_AUTO_DISCOVERY=false "$ELECTRON_VITE" build
  if [ -n "$ARCH_FLAG" ]; then
    CSC_IDENTITY_AUTO_DISCOVERY=false "$ELECTRON_BUILDER" --mac "$ARCH_FLAG"
  else
    CSC_IDENTITY_AUTO_DISCOVERY=false "$ELECTRON_BUILDER" --mac
  fi

  found_dmg=0
  shopt -s nullglob
  for dmg in "$REPO_ROOT/dist/Max-Scope-${VERSION}-"*.dmg; do
    found_dmg=1
    write_sha256 "$dmg"
  done
  shopt -u nullglob
  if [ "$found_dmg" -eq 0 ]; then
    echo "release-mac: no DMG found in dist/ for version $VERSION" >&2
    exit 1
  fi
  echo "release-mac: unsigned build complete."
  exit 0
fi

# ---- Signed & notarized build ----
if [ -n "${MAC_SIGN_IDENTITY:-}" ]; then
  export CSC_NAME="$MAC_SIGN_IDENTITY"
fi

DMG_SIGN_HASH=""
identity_pattern="${CSC_NAME:-Developer ID Application:}"
if [ -z "${CSC_LINK:-}" ]; then
  matching_ids="$(security find-identity -v -p codesigning 2>/dev/null | grep -F "$identity_pattern" || true)"
  if [ -z "$matching_ids" ]; then
    echo "release-mac: no valid code signing identity matching \"$identity_pattern\" found in keychain." >&2
    echo "release-mac: run with --unsigned for a local unsigned test build, or install your Developer ID Application certificate." >&2
    exit 1
  fi
  match_count="$(printf '%s\n' "$matching_ids" | grep -c '[^[:space:]]' || true)"
  if [ "$match_count" -gt 1 ]; then
    echo "release-mac: multiple code signing identities matched \"$identity_pattern\":" >&2
    printf '%s\n' "$matching_ids" >&2
    echo "release-mac: set MAC_SIGN_IDENTITY to select one identity." >&2
    exit 1
  fi
  DMG_SIGN_HASH="$(printf '%s\n' "$matching_ids" | awk '{print $2}')"
  if [[ ! "$DMG_SIGN_HASH" =~ ^[0-9A-Fa-f]{40}$ ]]; then
    echo "release-mac: could not parse 40-hex signing identity hash from: $matching_ids" >&2
    exit 1
  fi
  echo "release-mac: found signing identity matching \"$identity_pattern\" ($DMG_SIGN_HASH)"
fi

API_KEY="${APPLE_API_KEY:-${BK_NOTARY_KEY:-}}"
API_KEY_ID="${APPLE_API_KEY_ID:-${BK_NOTARY_KEY_ID:-}}"
API_ISSUER="${APPLE_API_ISSUER:-${BK_NOTARY_ISSUER:-}}"

if [ -z "$API_KEY" ] || [ -z "$API_KEY_ID" ] || [ -z "$API_ISSUER" ]; then
  NOTARY_FILE="${NOTARY_ENV:-${BK_NOTARY_ENV:-$HOME/.private_keys/notary.env}}"
  echo "release-mac: reading missing notary credentials from $NOTARY_FILE"
  load_notary_env_file "$NOTARY_FILE"
fi

if [ -z "$API_KEY" ] || [ -z "$API_KEY_ID" ] || [ -z "$API_ISSUER" ]; then
  echo "release-mac: missing notarization credentials (need APPLE_API_KEY/BK_NOTARY_KEY, *_KEY_ID, and *_ISSUER)." >&2
  exit 1
fi

API_KEY="$(expand_tilde "$API_KEY")"
check_private_file "App Store Connect API key (.p8)" "$API_KEY"

export APPLE_API_KEY="$API_KEY"
export APPLE_API_KEY_ID="$API_KEY_ID"
export APPLE_API_ISSUER="$API_ISSUER"

echo "release-mac: using App Store Connect API key ID $APPLE_API_KEY_ID"
echo "release-mac: building signed & notarized macOS DMG (version $VERSION)..."

"$ELECTRON_VITE" build
if [ -n "$ARCH_FLAG" ]; then
  "$ELECTRON_BUILDER" --mac "$ARCH_FLAG"
else
  "$ELECTRON_BUILDER" --mac
fi

# Verify unpacked .app bundle(s)
shopt -s nullglob
app_bundles=("$REPO_ROOT/dist/mac"*"/Max-Scope.app")
dmg_files=("$REPO_ROOT/dist/Max-Scope-${VERSION}-"*.dmg)
shopt -u nullglob

if [ "${#dmg_files[@]}" -eq 0 ]; then
  echo "release-mac: no DMG found in dist/ for version $VERSION" >&2
  exit 1
fi

for app_bundle in "${app_bundles[@]}"; do
  echo "release-mac: verifying app bundle $app_bundle"
  codesign --verify --deep --strict --verbose=2 "$app_bundle"
  spctl --assess --type execute --verbose=4 "$app_bundle"
done

for dmg in "${dmg_files[@]}"; do
  if [ -n "$DMG_SIGN_HASH" ]; then
    echo "release-mac: signing DMG $dmg"
    codesign --force --timestamp --sign "$DMG_SIGN_HASH" "$dmg"
    codesign --verify --strict --verbose=2 "$dmg"
  fi
  echo "release-mac: notarizing DMG $dmg"
  xcrun notarytool submit "$dmg" --wait --timeout 2h \
    --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER"
  echo "release-mac: stapling & validating DMG $dmg"
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  if [ -n "$DMG_SIGN_HASH" ]; then
    echo "release-mac: checking Gatekeeper assessment for $dmg"
    spctl --assess --type open --context context:primary-signature --verbose=4 "$dmg"
  fi
  write_sha256 "$dmg"
done

echo "release-mac: signed release complete."
