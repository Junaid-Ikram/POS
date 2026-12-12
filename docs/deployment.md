# Deployment, Packaging & Distribution Strategy — BillMate POS

## 1. Purpose
This document specifies the build, packaging, code signing, automatic update, and cloud deployment pipelines for **BillMate POS**.

## 2. Scope
Applies to Desktop POS standalone installers (Windows `.exe` / NSIS, Linux `.AppImage`/`.deb`) and Cloud Management Web Application deployment (Docker, Next.js standalone container, PostgreSQL).

## 3. Desktop Application Packaging (Electron Builder)

### 3.1. Build Targets
- **Windows (Primary Target for Pakistani POS Hardware)**: NSIS 1-Click Offline Installer & Portable Exe (`ia32` and `x64` architectures to support older Core 2 Duo / Celeron POS machines).
- **Linux (Secondary Target for Ubuntu/Debian Touch Kiosks)**: `.deb` and `.AppImage`.

### 3.2. Configuration (`electron-builder.yml`)
```yaml
appId: pk.billmate.pos
productName: BillMate POS
directories:
  output: release
  buildResources: build
files:
  - "dist/**/*"
  - "node_modules/**/*"
  - "!node_modules/**/@types"
extraResources:
  - from: "database/sqlite/migrations"
    to: "migrations"
  - from: "assets/audio"
    to: "audio"
win:
  target:
    - target: nsis
      arch:
        - x64
        - ia32
  icon: build/icon.ico
  requestedExecutionLevel: asInvoker
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: always
  createStartMenuShortcut: true
  deleteAppDataOnUninstall: false
```

## 4. Seamless Auto-Update Architecture (Offline-Safe)
1. **Background Download**: When internet connectivity is available, the Electron app queries the update manifest (`https://updates.billmate.pk/desktop/latest.json`).
2. **Cryptographic Signature Verification**: Update binary is downloaded and verified against BillMate's public RSA signing key.
3. **Graceful Apply on Shift Close**: Updates are **never** forced during an active cashier shift. The app prompts: `New Version Available. Apply now or update on next shift close?`

## 5. Cloud Web Application Deployment
- **Containerization**: Multi-stage Dockerfile producing a minimal Next.js standalone image ($< 150\text{MB}$).
- **Database Provisioning**: Managed PostgreSQL 16+ with automated daily WAL-G backup archiving.
- **Reverse Proxy**: NGINX / Cloudflare handling SSL termination, HTTP/2, and rate limiting.

## 6. Failure Recovery & Rollback
- If an update fails to launch, Electron's watchdog script detects crash-looping and rolls back to the previous stable binary within the application directory.

## 7. Security Considerations
- Executables are code-signed with EV Authenticode Certificate to eliminate Windows Defender SmartScreen warnings on client machines.

## 8. Testing Requirements
- Clean-machine installer smoke test on clean Windows 10 & 11 virtual machines with no pre-installed dependencies.

## 9. Acceptance Criteria
- Installer completes setup and launches working POS in $< 45\text{s}$ on a fresh machine.

## 10. Dependencies
- `electron-builder`, `docker`.
