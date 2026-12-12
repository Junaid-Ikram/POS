# Resilient Device Identity & Anti-Cloning — Billmate Licensing

## 1. Purpose
This document defines the device identity generation strategy, anti-cloning heuristics, and reactivation mechanisms for **Billmate Desktop POS**.

## 2. Core Philosophy: Resilient Installation Identity

> **Critical Design Principle**: Billmate **does NOT** rely on brittle hardware fingerprints (e.g. raw MAC address, BIOS serial, CPU ID, or hard drive serial). Brittle fingerprints cause false-positive lockouts when customers upgrade Windows, update their BIOS, or replace a network card.

Instead, Billmate uses a **hybrid resilient identity model**:
1. **Application Installation UUID**: A cryptographically random UUIDv7 generated on first install and stored in the OS-protected application data directory.
2. **Stable Hardware Profile Hash**: A composite SHA-256 hash computed over stable machine characteristics (OS architecture, primary display resolution, CPU model family, system install date).
3. **Controlled Self-Service Reactivation**: If a machine undergoes a major hardware rebuild, the merchant can deactivate the stale seat from the Customer Web Portal with one click and reactivate the new installation without calling support.

## 3. Identity Generation Algorithm

```typescript
import { createHash, randomUUID } from 'crypto';
import os from 'os';

export interface DeviceIdentity {
  deviceId: string;       // e.g. "dev_01J6A1B2C3D4E5F6G7H8"
  stableProfileHash: string;
  platform: string;
  hostname: string;
  osRelease: string;
}

export function generateInstallationIdentity(persistedId?: string): DeviceIdentity {
  const deviceId = persistedId || `dev_${randomUUID().replace(/-/g, '')}`;

  // Composite stable signals (resistant to minor peripheral changes)
  const profileInput = [
    os.platform(),
    os.arch(),
    os.cpus()[0]?.model || 'generic_cpu',
    os.totalmem().toString().slice(0, 3) // Rounded memory size
  ].join('|');

  const stableProfileHash = createHash('sha256').update(profileInput).digest('hex');

  return {
    deviceId,
    stableProfileHash,
    platform: os.platform(),
    hostname: os.hostname(),
    osRelease: os.release()
  };
}
```

## 4. Storage & Protection
- `deviceId` is persisted in:
  1. `AppData/Roaming/Billmate/device_identity.json` (Protected with Windows DPAPI / macOS Keychain / Linux SecretService).
  2. Local SQLite database table `device_state`.
- If an attacker clones the entire hard drive image to a second PC, the `device_id` will collide during online validation heartbeat, alerting the License Authority to a multi-device clone event.

## 5. Anti-Cloning Heartbeat Check
When online, the POS sends its `deviceId` along with a timestamped nonce. If the License Authority observes concurrent check-ins from distinct external IP addresses using the exact same `deviceId` within a 5-minute window, the license status is flagged for administrative review without immediately locking out legitimate offline terminals.
