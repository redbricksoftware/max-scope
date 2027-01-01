#!/usr/bin/env bash
set -euo pipefail

# release-mas.sh: Build, sign, verify, and optionally upload Max-Scope for the Mac App Store.
#
# Usage:
#   scripts/release-mas.sh [--universal] [--upload] [--help]
#
# Requirements:
#   - Mac App Store distribution provisioning profile at:
#       ${MAS_PROVISIONING_PROFILE:-build/embedded.provisionprofile}
#     matching bundle ID com.redbricksoftware.maxscope and App Group
#     6M373853AZ.com.redbricksoftware.maxscope.
#   - Signing certificates in the login keychain:
#       1) "Apple Distribution:" or "3rd Party Mac Developer Application:"
#       2) "Mac Installer Distribution:" or "3rd Party Mac Developer Installer:"
#   - For --upload, App Store Connect API key credentials from:
#       1) APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER
#       2) BK_NOTARY_KEY, BK_NOTARY_KEY_ID, BK_NOTARY_ISSUER
#       3) ${NOTARY_ENV:-${BK_NOTARY_ENV:-$HOME/.private_keys/notary.env}}
#          (parsed strictly as data, never sourced; must be mode 0600, owned by user).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

UNIVERSAL=0
UPLOAD=0

while [ $# -gt 0 ]; do
  case "$1" in
    --universal) UNIVERSAL=1 ;;
    --upload) UPLOAD=1 ;;
    -h|--help)
      sed -n '3,21p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "release-mas: unknown option: $1" >&2
      exit 1
      ;;
  esac
  shift
done

ELECTRON_VITE="$REPO_ROOT/node_modules/.bin/electron-vite"
ELECTRON_BUILDER="$REPO_ROOT/node_modules/.bin/electron-builder"

if [ ! -x "$ELECTRON_VITE" ] || [ ! -x "$ELECTRON_BUILDER" ]; then
  echo "release-mas: missing local build tools; run pnpm install first." >&2
  exit 1
fi

VERSION="$(node -p "require('./package.json').version")"
PROFILE_PATH="${MAS_PROVISIONING_PROFILE:-$REPO_ROOT/build/embedded.provisionprofile}"

get_file_mode() {
  stat -f %Lp "$1" 2>/dev/null || stat -c %a "$1" 2>/dev/null || echo "?"
}

check_private_file() {
  local label="$1"
  local file="$2"
  if [ ! -e "$file" ]; then
    echo "release-mas: $label does not exist: $file" >&2
    return 1
  fi
  if [ ! -f "$file" ]; then
    echo "release-mas: $label is not a regular file: $file" >&2
    return 1
  fi
  if [ ! -O "$file" ]; then
    echo "release-mas: $label must be owned by $(id -un): $file" >&2
    return 1
  fi
  local mode
  mode="$(get_file_mode "$file")"
  if [ "$mode" != "600" ]; then
    echo "release-mas: $label has mode $mode, must be 0600 (chmod 600 '$file')" >&2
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
    if [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]]; then
      continue
    fi
    if [[ "$line" =~ ^[[:space:]]*([A-Z][A-Z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      val="${BASH_REMATCH[2]}"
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
  echo "release-mas: wrote $dir/$base.sha256"
}

if [ ! -f "$PROFILE_PATH" ]; then
  echo "release-mas: missing Mac App Store provisioning profile: $PROFILE_PATH" >&2
  echo "release-mas: download a Mac App Store distribution profile for com.redbricksoftware.maxscope" >&2
  echo "release-mas: (with App Group 6M373853AZ.com.redbricksoftware.maxscope) and save it there," >&2
  echo "release-mas: or set MAS_PROVISIONING_PROFILE=/path/to/profile.provisionprofile." >&2
  exit 1
fi

codesign_ids="$(security find-identity -v -p codesigning 2>/dev/null || true)"
all_ids="$(security find-identity -v 2>/dev/null || true)"

app_id_match="$(printf '%s\n' "$codesign_ids" | grep -E 'Apple Distribution:|3rd Party Mac Developer Application:' || true)"
installer_id_match="$(printf '%s\n' "$all_ids" | grep -E 'Mac Installer Distribution:|3rd Party Mac Developer Installer:' || true)"

missing_cert=0
if [ -z "$app_id_match" ]; then
  echo "release-mas: missing 'Apple Distribution:' or '3rd Party Mac Developer Application:' certificate in login keychain." >&2
  missing_cert=1
fi
if [ -z "$installer_id_match" ]; then
  echo "release-mas: missing 'Mac Installer Distribution:' or '3rd Party Mac Developer Installer:' certificate in login keychain." >&2
  missing_cert=1
fi
if [ "$missing_cert" -ne 0 ]; then
  echo "release-mas: create/download both certificates in Apple Developer Portal (team 6M373853AZ) and import them into Keychain Access." >&2
  exit 1
fi

if [ -z "${CSC_NAME:-}" ]; then
  profile_xml="$(security cms -D -i "$PROFILE_PATH" 2>/dev/null || true)"
  if [ -n "$profile_xml" ]; then
    profile_cert_hash="$(PROFILE_XML="$profile_xml" CODESIGN_IDS="$codesign_ids" node -e '
      const { createHash } = require("node:crypto");
      const xml = process.env.PROFILE_XML || "";
      const ids = (process.env.CODESIGN_IDS || "").toUpperCase();
      const m = xml.match(/<key>DeveloperCertificates<\/key>\s*<array>([\s\S]*?)<\/array>/);
      if (!m) process.exit(0);
      const certs = [...m[1].matchAll(/<data>([\s\S]*?)<\/data>/g)];
      for (const c of certs) {
        const der = Buffer.from(c[1].replace(/\s+/g, ""), "base64");
        const sha1 = createHash("sha1").update(der).digest("hex").toUpperCase();
        if (ids.includes(sha1)) {
          process.stdout.write(sha1);
          process.exit(0);
        }
      }
    ')"
    if [ -n "$profile_cert_hash" ]; then
      # Do NOT export CSC_NAME to the app cert hash — electron-builder 26 applies CSC_NAME
      # when searching for the *installer* cert too, causing "Cannot find valid 3rd Party Mac
      # Developer Installer identity". Instead, pin the app cert solely via a temporary codesign shim.
      profile_cert_name="$(printf '%s\n' "$codesign_ids" | awk -v h="$profile_cert_hash" '$2 == h { if (match($0, /"[^"]+"/)) { print substr($0, RSTART + 1, RLENGTH - 2) } }')"
      if [ -n "$profile_cert_name" ]; then
        SHIM_DIR="$(mktemp -d)"
        trap 'rm -rf "$SHIM_DIR"' EXIT
        cat > "$SHIM_DIR/codesign" <<'SHIM'
#!/usr/bin/env bash
args=()
expect_sign=0
for arg in "$@"; do
  if [ "$expect_sign" -eq 1 ]; then
    if [ "$arg" = "$MAS_AMBIGUOUS_CERT_NAME" ]; then
      args+=("$MAS_PINNED_CERT_HASH")
    else
      args+=("$arg")
    fi
    expect_sign=0
  elif [ "$arg" = "--sign" ] || [ "$arg" = "-s" ]; then
    args+=("$arg")
    expect_sign=1
  else
    args+=("$arg")
  fi
done
exec /usr/bin/codesign "${args[@]}"
SHIM
        chmod +x "$SHIM_DIR/codesign"
        export MAS_AMBIGUOUS_CERT_NAME="$profile_cert_name"
        export MAS_PINNED_CERT_HASH="$profile_cert_hash"
        export PATH="$SHIM_DIR:$PATH"
        echo "release-mas: pinning '$profile_cert_name' to $profile_cert_hash via codesign shim"
      fi
    fi
  fi
fi

echo "release-mas: building Mac App Store package (version $VERSION)..."
"$ELECTRON_VITE" build

builder_args=(--mac mas)
if [ "$UNIVERSAL" -eq 1 ]; then
  builder_args+=(--universal)
fi
if [ -n "${MAS_PROVISIONING_PROFILE:-}" ]; then
  builder_args+=("-c.mas.provisioningProfile=$PROFILE_PATH")
fi

"$ELECTRON_BUILDER" "${builder_args[@]}"

shopt -s nullglob
pkg_files=("$REPO_ROOT/dist/Max-Scope-${VERSION}-"*"-mas.pkg")
shopt -u nullglob

if [ "${#pkg_files[@]}" -eq 0 ]; then
  echo "release-mas: no MAS .pkg found in dist/ for version $VERSION" >&2
  exit 1
fi

for pkg in "${pkg_files[@]}"; do
  write_sha256 "$pkg"
done

if [ "$UPLOAD" -eq 1 ]; then
  API_KEY="${APPLE_API_KEY:-${BK_NOTARY_KEY:-}}"
  API_KEY_ID="${APPLE_API_KEY_ID:-${BK_NOTARY_KEY_ID:-}}"
  API_ISSUER="${APPLE_API_ISSUER:-${BK_NOTARY_ISSUER:-}}"

  if [ -z "$API_KEY" ] || [ -z "$API_KEY_ID" ] || [ -z "$API_ISSUER" ]; then
    NOTARY_FILE="${NOTARY_ENV:-${BK_NOTARY_ENV:-$HOME/.private_keys/notary.env}}"
    echo "release-mas: reading missing App Store Connect credentials from $NOTARY_FILE"
    load_notary_env_file "$NOTARY_FILE"
  fi

  if [ -z "$API_KEY" ] || [ -z "$API_KEY_ID" ] || [ -z "$API_ISSUER" ]; then
    echo "release-mas: missing App Store Connect credentials (need APPLE_API_KEY/BK_NOTARY_KEY, *_KEY_ID, and *_ISSUER)." >&2
    exit 1
  fi

  API_KEY="$(expand_tilde "$API_KEY")"
  check_private_file "App Store Connect API key (.p8)" "$API_KEY"
  export API_PRIVATE_KEYS_DIR="$(dirname "$API_KEY")"

  for pkg in "${pkg_files[@]}"; do
    echo "release-mas: uploading $pkg to App Store Connect (key ID $API_KEY_ID)..."
    xcrun altool --upload-app \
      --type macos \
      --file "$pkg" \
      --apiKey "$API_KEY_ID" \
      --apiIssuer "$API_ISSUER"
  done
  echo "release-mas: upload complete."
else
  echo "release-mas: build complete. Run with --upload to submit to App Store Connect."
fi
