# Code Signing & Packaging Guide

Max-Scope ships with full branding (`Max-Scope`, custom icons, macOS hardened runtime + camera entitlement, and Windows installer metadata) and supports both unsigned local builds and signed releases matching the Barkhausen signing setup.

## Dev vs. Packaged App Branding

- **`pnpm dev`** runs your app inside the generic `Electron.app` development host binary, so macOS shows `Electron` in the top-left menu bar (even though the window title, About panel, and Dock icon are updated to `Max-Scope`).
- **Packaged builds** (`Max-Scope.app` / `.dmg` and `Max-Scope-<version>-Setup.exe`) use the real app bundle and executable, so **Max-Scope** and the custom microscope icon appear everywhere: menu bar, Dock, Finder, Spotlight, Applications folder, Taskbar, Start Menu, Installer, and Add/Remove Programs.

## Icons

Source icon: `build/icon.png` (1024×1024 PNG).

Regenerate `build/icon.icns` (macOS) and `build/icon.ico` (Windows) on macOS:

```bash
pnpm run icons:build
```

## macOS Signing & Notarization (Local)

Uses your `Developer ID Application:` certificate from the login keychain and an App Store Connect API key (`notarytool`).

### Unsigned local test build

```bash
pnpm run release:mac:unsigned
# or:
pnpm run package:mac:unsigned
```

### Signed & notarized release build

```bash
pnpm run release:mac
# optional universal (arm64 + x64):
bash scripts/release-mac.sh --universal
```

`scripts/release-mac.sh` resolves notarization credentials in this order (never printing secret values):

1. `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`
2. `BK_NOTARY_KEY`, `BK_NOTARY_KEY_ID`, `BK_NOTARY_ISSUER`
3. `${NOTARY_ENV:-${BK_NOTARY_ENV:-$HOME/.private_keys/notary.env}}` (must be owned by you with mode `0600`)

The referenced `.p8` key file must also be mode `0600`.

The script signs `Max-Scope.app` with hardened runtime + `build/entitlements.mac.plist`, notarizes and staples both the `.app` and `.dmg`, verifies both with `codesign` and `spctl`, and writes `dist/Max-Scope-<version>-<arch>.dmg.sha256`.

### Optional macOS GitHub Actions secrets

If you want CI to sign and notarize macOS builds in [release.yml](../.github/workflows/release.yml), add:

- `MAC_CSC_LINK` (base64 `.p12` containing Developer ID Application cert + key)
- `MAC_CSC_KEY_PASSWORD`
- `APPLE_API_KEY_BASE64` (base64 `.p8` API key)
- `APPLE_API_KEY_ID`
- `APPLE_API_ISSUER`

Without those secrets, CI builds and uploads an unsigned DMG.

## Windows Signing (Azure Artifact Signing / Microsoft Trusted Signing)

Max-Scope uses a custom `electron-builder` hook (`build/win-sign.cjs` → `scripts/sign-windows.ps1`) adapted from Barkhausen's `BkSign.ps1` so signing runs with **zero stored secrets** via GitHub Actions OIDC (`azure/login`).

> **Why not `win.azureSignOptions`?** `electron-builder` v25's built-in Azure provider requires `AZURE_CLIENT_SECRET` (no OIDC) and installs the deprecated `TrustedSigning` 0.4.1 PowerShell module. Calling `signtool` with the SHA-256-pinned `Microsoft.ArtifactSigning.Client` dlib mirrors Barkhausen's production setup cleanly.

### GitHub Repository & Environment Setup

1. Set repository variable:
   - `WINDOWS_SIGNING=on` (or `BK_WINDOWS_SIGNING=on`)
2. Create a GitHub Environment named `windows-release` (recommended: require reviewer approval and restrict to `v*` tags) with variables:
   - `AZURE_CLIENT_ID`
   - `AZURE_TENANT_ID`
   - `AZURE_SUBSCRIPTION_ID`
   - `SIGNING_ENDPOINT` (or `BK_SIGNING_ENDPOINT`), e.g. `https://eus.codesigning.azure.net/`
   - `SIGNING_ACCOUNT` (or `BK_SIGNING_ACCOUNT`)
   - `SIGNING_PROFILE` (or `BK_SIGNING_PROFILE`)
   - `SIGNING_PUBLISHER` (optional, defaults to `RedBrick Software, Inc.`; or `BK_SIGNING_PUBLISHER`)
3. Add a federated credential in Entra ID trusting `repo:<owner>/max-scope:environment:windows-release`.

### Local unsigned Windows build

```bash
pnpm run package:win:unsigned
```

## Manual Verification Commands

macOS:

```bash
codesign --verify --deep --strict --verbose=2 dist/mac-arm64/Max-Scope.app
spctl --assess --type execute --verbose=4 dist/mac-arm64/Max-Scope.app
xcrun stapler validate dist/Max-Scope-0.1.0-arm64.dmg
spctl --assess --type open --context context:primary-signature --verbose=4 dist/Max-Scope-0.1.0-arm64.dmg
```

Windows (PowerShell):

```powershell
.\scripts\sign-windows.ps1 -Mode verify -Path dist\Max-Scope-0.1.0-Setup.exe
```
