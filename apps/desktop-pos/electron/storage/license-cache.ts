import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  computeHardwareProfileHash,
  type SignedLicenseArtifact,
  type SignedLeaseArtifact,
  type TrustedPublicKey
} from '../../../../packages/licensing-client/src/index.ts';
import {
  hardenWindowsDirectoryAcl,
  shredAndRemoveFileSync,
  writeFileAtomicSync
} from '../../../../packages/database/src/encrypted-storage.ts';
import { SealedEnvelopeCodec, type SafeStorageLike } from './secure-vault.ts';

export interface LocalLicenseStore {
  license: SignedLicenseArtifact | null;
  lease: SignedLeaseArtifact | null;
  trustStore: Record<string, TrustedPublicKey>;
  lastTrustedTimestamp: number;
}

export interface PersistedAirgapChallenge {
  challengeId: string;
  licenseId: string;
  businessId: string;
  businessName: string;
  deviceId: string;
  counter: number;
  currentLeaseValidUntil: string;
  licenseExpiresAt: string;
  requestedDays: number;
  nonce: string;
  createdAt: string;
  expiresAt: string;
  failedAttempts: number;
  status: 'ACTIVE' | 'REDEEMED' | 'EXPIRED' | 'LOCKED_OUT';
  encodedChallenge: string;
}

export interface PersistedAirgapExtension {
  licenseId: string;
  deviceId: string;
  challengeId: string;
  counter: number;
  grantedDays: number;
  validUntilIso: string;
  grantedAtIso: string;
}

export interface SealedAirgapState {
  licenseId: string;
  deviceId: string;
  monotonicCounter: number;
  consumedCounters: number[];
  activeChallenge: PersistedAirgapChallenge | null;
  activeExtension: PersistedAirgapExtension | null;
  extensionHistory: PersistedAirgapExtension[];
}

export class DesktopLicenseCache {
  private storageDir: string;
  private licenseFilePath: string;
  private leaseFilePath: string;
  private trustStorePath: string;
  private clockSealedPath: string;
  private secondaryClockSealedPath: string;
  private legacyClockPath: string;
  private legacyAnchorPath: string;
  private authorityUrlFilePath: string;
  private syncTokenSealedPath: string;
  private legacySyncTokenPath: string;
  private airgapSealedPath: string;
  private legacyEmergencyGracePath: string;
  private codec: SealedEnvelopeCodec;

  constructor(customStorageDir?: string, safeStorage?: SafeStorageLike) {
    if (customStorageDir) {
      this.storageDir = customStorageDir;
    } else if (process.env.APPDATA) {
      this.storageDir = path.join(process.env.APPDATA, 'Billmate POS', 'license-data');
    } else {
      const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
      this.storageDir = path.join(home, '.billmate-pos', 'license-data');
    }
    if (!fs.existsSync(this.storageDir)) {
      fs.mkdirSync(this.storageDir, { recursive: true });
      hardenWindowsDirectoryAcl(this.storageDir);
    }

    this.codec = new SealedEnvelopeCodec('BMT_LICENSE_CACHE_SEAL_V1', safeStorage);

    this.licenseFilePath = path.join(this.storageDir, 'license.json');
    this.leaseFilePath = path.join(this.storageDir, 'lease.json');
    this.trustStorePath = path.join(this.storageDir, 'trust-store.json');
    this.clockSealedPath = path.join(this.storageDir, 'clock-state.sealed');
    this.secondaryClockSealedPath = path.join(path.dirname(this.storageDir), '.bmt_clock_anchor.sealed');
    this.legacyClockPath = path.join(this.storageDir, 'clock-state.json');
    this.legacyAnchorPath = path.join(this.storageDir, '.sec_anchor.dat');
    this.authorityUrlFilePath = path.join(this.storageDir, 'authority-url.txt');
    this.syncTokenSealedPath = path.join(this.storageDir, 'sync-token.sealed');
    this.legacySyncTokenPath = path.join(this.storageDir, 'sync-token.txt');
    this.airgapSealedPath = path.join(this.storageDir, 'airgap-lease.sealed');
    this.legacyEmergencyGracePath = path.join(this.storageDir, 'emergency-grace.json');

    this.migrateLegacyPlaintextFiles();
  }

  private migrateLegacyPlaintextFiles(): void {
    // 1. Migrate plaintext sync-token.txt -> sealed sync-token.sealed
    try {
      if (fs.existsSync(this.legacySyncTokenPath)) {
        const legacyToken = fs.readFileSync(this.legacySyncTokenPath, 'utf-8').trim();
        if (legacyToken && !fs.existsSync(this.syncTokenSealedPath)) {
          this.saveSyncToken(legacyToken);
        }
        shredAndRemoveFileSync(this.legacySyncTokenPath);
      }
    } catch { /* ignore */ }

    // 2. Migrate plaintext clock-state.json / .sec_anchor.dat -> sealed clock anchors
    try {
      let legacyMaxTs = 0;
      if (fs.existsSync(this.legacyClockPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.legacyClockPath, 'utf-8'));
        legacyMaxTs = Math.max(legacyMaxTs, Number(parsed?.lastTrustedTimestamp || 0));
        shredAndRemoveFileSync(this.legacyClockPath);
      }
      if (fs.existsSync(this.legacyAnchorPath)) {
        const rawTs = parseInt(fs.readFileSync(this.legacyAnchorPath, 'utf-8'), 10) || 0;
        legacyMaxTs = Math.max(legacyMaxTs, rawTs);
        shredAndRemoveFileSync(this.legacyAnchorPath);
      }
      if (legacyMaxTs > 0) {
        this.recordTrustedTimestamp(legacyMaxTs);
      }
    } catch { /* ignore */ }

    // 3. Remove legacy insecure unsigned emergency-grace.json
    try {
      if (fs.existsSync(this.legacyEmergencyGracePath)) {
        shredAndRemoveFileSync(this.legacyEmergencyGracePath);
      }
    } catch { /* ignore */ }
  }

  public getStorageDir(): string {
    return this.storageDir;
  }

  public getAuthorityUrl(): string | null {
    try {
      if (!fs.existsSync(this.authorityUrlFilePath)) return null;
      const url = fs.readFileSync(this.authorityUrlFilePath, 'utf-8').trim();
      return url || null;
    } catch {
      return null;
    }
  }

  public saveAuthorityUrl(url: string): void {
    try {
      fs.writeFileSync(this.authorityUrlFilePath, url.trim(), 'utf-8');
    } catch {}
  }

  public getLicense(): SignedLicenseArtifact | null {
    try {
      if (!fs.existsSync(this.licenseFilePath)) return null;
      const content = fs.readFileSync(this.licenseFilePath, 'utf-8');
      return JSON.parse(content);
    } catch {
      return null;
    }
  }

  public saveLicense(artifact: SignedLicenseArtifact): void {
    writeFileAtomicSync(this.licenseFilePath, Buffer.from(JSON.stringify(artifact, null, 2), 'utf-8'));
    if (artifact.payload?.issued_at) {
      const issuedMs = new Date(artifact.payload.issued_at).getTime();
      if (Number.isFinite(issuedMs) && issuedMs > 0) {
        this.recordTrustedTimestamp(issuedMs);
      }
    }
  }

  public clearLicense(): void {
    if (fs.existsSync(this.licenseFilePath)) {
      try { fs.unlinkSync(this.licenseFilePath); } catch {}
    }
    if (fs.existsSync(this.syncTokenSealedPath)) {
      try { fs.unlinkSync(this.syncTokenSealedPath); } catch {}
    }
    if (fs.existsSync(this.airgapSealedPath)) {
      try { fs.unlinkSync(this.airgapSealedPath); } catch {}
    }
    this.clearLease();
  }

  public getLease(): SignedLeaseArtifact | null {
    try {
      if (!fs.existsSync(this.leaseFilePath)) return null;
      const content = fs.readFileSync(this.leaseFilePath, 'utf-8');
      return JSON.parse(content);
    } catch {
      return null;
    }
  }

  public saveLease(artifact: SignedLeaseArtifact): void {
    writeFileAtomicSync(this.leaseFilePath, Buffer.from(JSON.stringify(artifact, null, 2), 'utf-8'));
    if (artifact.payload?.issued_at) {
      const issuedMs = new Date(artifact.payload.issued_at).getTime();
      if (Number.isFinite(issuedMs) && issuedMs > 0) {
        this.recordTrustedTimestamp(issuedMs);
      }
    }
  }

  public clearLease(): void {
    if (fs.existsSync(this.leaseFilePath)) {
      try { fs.unlinkSync(this.leaseFilePath); } catch {}
    }
  }

  public getTrustStore(bootstrapKeys: Record<string, TrustedPublicKey>): Record<string, TrustedPublicKey> {
    try {
      if (!fs.existsSync(this.trustStorePath)) {
        this.saveTrustStore(bootstrapKeys, false);
        return bootstrapKeys;
      }
      const content = fs.readFileSync(this.trustStorePath, 'utf-8');
      const loaded = JSON.parse(content);
      if (loaded && loaded.__authoritativeServerSynced === true && loaded.keys && typeof loaded.keys === 'object') {
        // Once synced with a live Authority Server, trust ONLY the Authority Server's published keys
        // (never re-inject hardcoded local dev bootstrap keys from another server environment!)
        if (Object.keys(loaded.keys).length > 0) {
          return loaded.keys;
        }
      }
      const flatKeys = loaded?.keys && typeof loaded.keys === 'object' ? loaded.keys : loaded;
      return { ...bootstrapKeys, ...flatKeys };
    } catch {
      return bootstrapKeys;
    }
  }

  public saveTrustStore(store: Record<string, TrustedPublicKey>, authoritativeFromServer: boolean = false): void {
    const payload = authoritativeFromServer
      ? { __authoritativeServerSynced: true, syncedAt: new Date().toISOString(), keys: store }
      : { __authoritativeServerSynced: false, keys: store };
    writeFileAtomicSync(this.trustStorePath, Buffer.from(JSON.stringify(payload, null, 2), 'utf-8'));
  }

  public getLastTrustedTimestamp(): number {
    let primaryTs = 0;
    let tampered = false;

    if (fs.existsSync(this.clockSealedPath)) {
      try {
        const data = this.codec.unsealObject<{ lastTrustedTimestamp: number }>(
          fs.readFileSync(this.clockSealedPath)
        );
        primaryTs = Number(data?.lastTrustedTimestamp || 0);
      } catch {
        tampered = true;
      }
    }

    let secondaryTs = 0;
    if (fs.existsSync(this.secondaryClockSealedPath)) {
      try {
        const data = this.codec.unsealObject<{ lastTrustedTimestamp: number }>(
          fs.readFileSync(this.secondaryClockSealedPath)
        );
        secondaryTs = Number(data?.lastTrustedTimestamp || 0);
      } catch {
        tampered = true;
      }
    }

    const maxAnchor = Math.max(primaryTs, secondaryTs);
    if (maxAnchor > 0) {
      return maxAnchor;
    }

    // If an attacker corrupted BOTH clock anchors to bypass monotonic rollback checks, push anchor into future to force re-verification!
    if (tampered) {
      return Date.now() + 365 * 24 * 3600 * 1000;
    }

    const lease = this.getLease();
    if (lease?.payload?.issued_at) {
      return new Date(lease.payload.issued_at).getTime();
    }

    const lic = this.getLicense();
    if (lic?.payload?.issued_at) {
      return new Date(lic.payload.issued_at).getTime();
    }

    return Date.now();
  }

  /**
   * Monotonically advances the sealed trusted clock anchor (never moves backwards).
   */
  public recordTrustedTimestamp(ts: number): void {
    if (!Number.isFinite(ts) || ts <= 0) return;
    let current = 0;
    try {
      if (fs.existsSync(this.clockSealedPath)) {
        const d = this.codec.unsealObject<{ lastTrustedTimestamp: number }>(fs.readFileSync(this.clockSealedPath));
        current = Math.max(current, Number(d?.lastTrustedTimestamp || 0));
      }
    } catch { /* ignore */ }
    try {
      if (fs.existsSync(this.secondaryClockSealedPath)) {
        const d = this.codec.unsealObject<{ lastTrustedTimestamp: number }>(fs.readFileSync(this.secondaryClockSealedPath));
        current = Math.max(current, Number(d?.lastTrustedTimestamp || 0));
      }
    } catch { /* ignore */ }

    const monotonicTs = Math.max(current, ts);
    const sealed = this.codec.sealObject({ lastTrustedTimestamp: monotonicTs, updatedAt: new Date().toISOString() });
    try {
      writeFileAtomicSync(this.clockSealedPath, sealed);
    } catch { /* ignore */ }
    try {
      writeFileAtomicSync(this.secondaryClockSealedPath, sealed);
    } catch { /* ignore */ }
  }

  public getOrSetDeviceId(): string {
    const deviceIdPath = path.join(this.storageDir, 'device-identity.json');
    const currentHardwareHash = computeHardwareProfileHash();

    try {
      if (fs.existsSync(deviceIdPath)) {
        const content = fs.readFileSync(deviceIdPath, 'utf-8');
        const data = JSON.parse(content);
        if (data.deviceId && (!data.stableProfileHash || data.stableProfileHash === currentHardwareHash)) {
          if (!data.stableProfileHash) {
            writeFileAtomicSync(
              deviceIdPath,
              Buffer.from(JSON.stringify({ ...data, stableProfileHash: currentHardwareHash }, null, 2), 'utf-8')
            );
          }
          return data.deviceId;
        }
      }
    } catch {}

    const newDeviceId = `dev_${currentHardwareHash.slice(0, 16)}`;
    try {
      writeFileAtomicSync(
        deviceIdPath,
        Buffer.from(
          JSON.stringify(
            {
              deviceId: newDeviceId,
              stableProfileHash: currentHardwareHash,
              createdAt: new Date().toISOString()
            },
            null,
            2
          ),
          'utf-8'
        )
      );
    } catch {}
    return newDeviceId;
  }

  public saveSyncToken(token: string): void {
    try {
      const sealed = this.codec.sealObject({ token: token.trim(), savedAt: new Date().toISOString() });
      writeFileAtomicSync(this.syncTokenSealedPath, sealed);
    } catch {}
  }

  public getSyncToken(): string | null {
    try {
      if (fs.existsSync(this.syncTokenSealedPath)) {
        const unsealed = this.codec.unsealObject<{ token: string }>(fs.readFileSync(this.syncTokenSealedPath));
        return unsealed?.token?.trim() || null;
      }
    } catch {}
    return null;
  }

  private loadAllAirgapStates(): Record<string, SealedAirgapState> {
    try {
      if (!fs.existsSync(this.airgapSealedPath)) return {};
      return this.codec.unsealObject<Record<string, SealedAirgapState>>(fs.readFileSync(this.airgapSealedPath)) || {};
    } catch {
      return {};
    }
  }

  private saveAllAirgapStates(map: Record<string, SealedAirgapState>): void {
    writeFileAtomicSync(this.airgapSealedPath, this.codec.sealObject(map));
  }

  public getAirgapState(licenseId: string, deviceId: string): SealedAirgapState {
    const key = `${licenseId}:${deviceId}`;
    const all = this.loadAllAirgapStates();
    if (all[key]) {
      return all[key];
    }
    return {
      licenseId,
      deviceId,
      monotonicCounter: 0,
      consumedCounters: [],
      activeChallenge: null,
      activeExtension: null,
      extensionHistory: []
    };
  }

  public saveAirgapState(state: SealedAirgapState): void {
    const key = `${state.licenseId}:${state.deviceId}`;
    const all = this.loadAllAirgapStates();
    all[key] = state;
    this.saveAllAirgapStates(all);
  }

  /**
   * Returns the valid, tamper-sealed air-gapped lease extension if active and within monotonic clock bounds.
   */
  public getValidAirgapExtension(licenseId: string, deviceId: string, nowMs: number = Date.now()): PersistedAirgapExtension | null {
    const lastTrusted = this.getLastTrustedTimestamp();
    // Enforce monotonic clock check: if system clock was rolled back by > 5 minutes, reject offline extension!
    if (nowMs + 5 * 60 * 1000 < lastTrusted) {
      return null;
    }
    const state = this.getAirgapState(licenseId, deviceId);
    const ext = state.activeExtension;
    if (!ext) return null;
    if (ext.licenseId !== licenseId || ext.deviceId !== deviceId) return null;
    const validUntilMs = new Date(ext.validUntilIso).getTime();
    if (!Number.isFinite(validUntilMs) || validUntilMs <= Math.max(nowMs, lastTrusted)) {
      return null;
    }
    return ext;
  }

  public hasValidEmergencyGrace(licenseId: string, nowMs: number = Date.now()): boolean {
    const deviceId = this.getOrSetDeviceId();
    return Boolean(this.getValidAirgapExtension(licenseId, deviceId, nowMs));
  }

  public clearAllCache(): void {
    this.clearLicense();
    for (const f of [
      this.syncTokenSealedPath,
      this.legacySyncTokenPath,
      this.legacyEmergencyGracePath,
      this.trustStorePath,
      this.authorityUrlFilePath
    ]) {
      if (fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch {}
      }
    }
    // Note: Intentionally preserve clockSealedPath, secondaryClockSealedPath, and airgapSealedPath consumedCounters
    // so clearing cache / logging out CANNOT reset monotonic clock anti-rollback or replay redeemed offline PINs!
  }
}
