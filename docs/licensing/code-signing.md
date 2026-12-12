# Application Binary Code Signing — Billmate

## 1. Purpose
This document specifies binary code signing for **Billmate Desktop POS** distribution packages (Windows `.exe`/NSIS, Linux `.deb`/`.AppImage`) to establish binary authenticity and prevent malware injection.

## 2. Distinction: Code Signing vs License Signing

> **Critical Distinction**:
> - **License Signing (Ed25519)**: Verifies the **customer's entitlement payload** (Plan, Expiration, Features) at runtime.
> - **Code Signing (Authenticode / GPG)**: Verifies that the **executable application binary** was compiled and released by Billmate and has not been infected with malware or tampered with on disk.

## 3. Windows Authenticode Pipeline
- **Certificate**: Extended Validation (EV) Code Signing Certificate stored in hardware token / Azure Key Vault.
- **Signing Tool**: `signtool.exe` with RFC 3161 timestamping (`http://timestamp.digicert.com`).
- **Target Files**: All `.exe`, `.dll`, and installer payloads created by `electron-builder`.
- **User Experience**: Eliminates Windows SmartScreen warnings ("Unknown Publisher") during installation on merchant POS hardware.

## 4. Auto-Update Signature Verification
- When Electron auto-updater downloads an update package, it verifies the cryptographic hash against the official `latest.yml` release manifest signed with Billmate's release key.
- Corrupted or modified update files are discarded immediately before extraction.
