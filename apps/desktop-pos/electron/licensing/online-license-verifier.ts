import {
  verifyOfflineLicense,
  type SignedLicenseArtifact,
  type TrustedPublicKey
} from '../../../../packages/licensing-client/src/index.ts';
import type { DesktopLicenseCache } from '../storage/license-cache.ts';

export const DEFAULT_PRODUCTION_AUTHORITY_URL = 'http://161.97.163.157:4000';

export interface OnlineLicenseRefreshResult {
  onlineReachable: boolean;
  renewed: boolean;
  invalidated: boolean;
  authorityUrl: string;
  statusCode: string;
  checkedAt: string;
  message: string;
}

const TERMINAL_LOCKDOWN_CODES = new Set([
  'NOT_FOUND',
  'LICENSE_NOT_FOUND',
  'LICENSE_REVOKED',
  'LICENSE_SUSPENDED',
  'LICENSE_EXPIRED',
  'DEVICE_DEACTIVATED',
  'DEVICE_NOT_FOUND',
  'DEVICE_UNAUTHORIZED',
  'DEVICE_MISMATCH'
]);

function normalizeBaseUrl(rawUrl: string): string {
  let clean = (rawUrl || '').trim();
  if (!clean) clean = DEFAULT_PRODUCTION_AUTHORITY_URL;
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    clean = `http://${clean}`;
  }
  return clean.replace(/\/+$/, '');
}

function isLoopbackAuthorityUrl(urlStr: string): boolean {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1';
  } catch {
    return false;
  }
}

async function fetchAuthorityPublicKeys(
  baseUrl: string,
  timeoutMs: number = 3200
): Promise<Record<string, TrustedPublicKey> | null> {
  try {
    const res = await fetch(`${baseUrl}/api/v1/licensing/public-keys`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (json?.success && json?.data && typeof json.data === 'object' && Object.keys(json.data).length > 0) {
      return json.data as Record<string, TrustedPublicKey>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Performs strict online verification against the License Authority Server whenever reachable:
 * 1. Auto-fails over from a dead legacy `http://localhost:4000` dev URL to LAN discovery or the live production VPS (`http://161.97.163.157:4000`) when `allowProductionFallback` is enabled.
 * 2. Pins the Authority Server's authoritative Ed25519 public key registry (removing any unrelated dev bootstrap keys) and verifies the local license signature against it.
 * 3. Calls `/api/v1/licensing/lease/renew` and `/api/v1/licensing/validate`.
 * 4. If the Authority Server is reachable and reports that the license DOES NOT EXIST (`404 NOT_FOUND`), was DELETED, REVOKED, SUSPENDED, EXPIRED, DEACTIVATED, or signed by an UNTRUSTED KEY, immediately purges the local license cache and locks the terminal!
 * 5. Only when the Authority Server is genuinely unreachable over the network (`ECONNREFUSED` / offline) does the terminal gracefully retain its cryptographically verified offline lease.
 */
export async function verifyAndRenewOnlineLicense(params: {
  licenseCache: DesktopLicenseCache;
  localDeviceId: string;
  authorityUrl: string;
  fallbackProductionUrl?: string;
  allowProductionFallback?: boolean;
  discoverLanUrl?: () => Promise<string | null>;
  onAuthorityUrlChanged?: (newUrl: string) => void;
  onInvalidated?: (reason: string, errorCode: string) => void;
  onArtifactRefreshed?: (artifact: SignedLicenseArtifact, syncToken?: string) => void;
}): Promise<OnlineLicenseRefreshResult> {
  const checkedAt = new Date().toISOString();
  let targetUrl = normalizeBaseUrl(params.authorityUrl);
  const prodFallback = normalizeBaseUrl(params.fallbackProductionUrl || DEFAULT_PRODUCTION_AUTHORITY_URL);

  // 1. Probe target Authority Server & auto-recover if stuck on dead localhost:4000 from earlier local testing
  let serverKeys = await fetchAuthorityPublicKeys(targetUrl, 3200);

  if (!serverKeys && isLoopbackAuthorityUrl(targetUrl) && params.allowProductionFallback !== false) {
    if (params.discoverLanUrl) {
      try {
        const lanUrl = await params.discoverLanUrl();
        if (lanUrl) {
          const cleanLan = normalizeBaseUrl(lanUrl);
          const lanKeys = await fetchAuthorityPublicKeys(cleanLan, 2500);
          if (lanKeys) {
            targetUrl = cleanLan;
            serverKeys = lanKeys;
            params.licenseCache.saveAuthorityUrl(targetUrl);
            params.onAuthorityUrlChanged?.(targetUrl);
          }
        }
      } catch {
        // Ignore LAN discovery errors
      }
    }

    if (!serverKeys && prodFallback && prodFallback !== targetUrl) {
      const prodKeys = await fetchAuthorityPublicKeys(prodFallback, 3500);
      if (prodKeys) {
        targetUrl = prodFallback;
        serverKeys = prodKeys;
        params.licenseCache.saveAuthorityUrl(targetUrl);
        params.onAuthorityUrlChanged?.(targetUrl);
      }
    }
  }

  // Genuine offline mode: network / server unreachable -> retain signed offline lease
  if (!serverKeys) {
    return {
      onlineReachable: false,
      renewed: false,
      invalidated: false,
      authorityUrl: targetUrl,
      statusCode: 'OFFLINE_UNREACHABLE',
      checkedAt,
      message: `Cannot reach License Server at ${targetUrl}. Terminal is operating on its signed offline lease.`
    };
  }

  // 2. Server IS online! Pin its authoritative Ed25519 public keys (purges unrelated dev bootstrap keys)
  params.licenseCache.saveTrustStore(serverKeys, true);

  const cachedLicense = params.licenseCache.getLicense();
  if (!cachedLicense) {
    return {
      onlineReachable: true,
      renewed: false,
      invalidated: false,
      authorityUrl: targetUrl,
      statusCode: 'NO_LICENSE',
      checkedAt,
      message: `Connected to License Authority (${targetUrl}). Terminal awaits license activation.`
    };
  }

  const licKeyLabel = cachedLicense.payload?.license_key || cachedLicense.payload?.license_id || 'Unknown';
  const bizLabel = cachedLicense.payload?.business_name ? ` (${cachedLicense.payload.business_name})` : '';

  const invalidateNow = (code: string, reason: string): OnlineLicenseRefreshResult => {
    params.licenseCache.clearLicense();
    params.onInvalidated?.(reason, code);
    return {
      onlineReachable: true,
      renewed: false,
      invalidated: true,
      authorityUrl: targetUrl,
      statusCode: code,
      checkedAt,
      message: reason
    };
  };

  // 3. Cryptographically verify cached license against the LIVE Authority Server's public keys!
  // If cachedLicense was issued by a completely different server (e.g. an old localhost dev server with a different keypair), lock immediately!
  const keyCheck = verifyOfflineLicense(
    cachedLicense,
    params.localDeviceId,
    serverKeys,
    params.licenseCache.getLastTrustedTimestamp()
  );
  if (!keyCheck.isValid && keyCheck.errorCode !== 'CLOCK_ROLLBACK') {
    const code = keyCheck.errorCode || 'AUTHORITY_KEY_MISMATCH';
    return invalidateNow(
      code,
      `Cached license ${licKeyLabel}${bizLabel} is not recognized or not signed by Authority Server ${targetUrl} (${code}). Local session cleared — please activate a valid license.`
    );
  }

  // 4. Verify license existence, active status & terminal seat registration on the live Authority Server
  try {
    const renewRes = await fetch(`${targetUrl}/api/v1/licensing/lease/renew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseId: cachedLicense.payload.license_id,
        deviceId: params.localDeviceId
      }),
      signal: AbortSignal.timeout(4500)
    });

    let renewJson: any = null;
    try {
      renewJson = await renewRes.json();
    } catch {
      renewJson = null;
    }

    const errCode = String(renewJson?.code || '');
    if (
      renewRes.status === 404 ||
      renewRes.status === 403 ||
      TERMINAL_LOCKDOWN_CODES.has(errCode)
    ) {
      const effectiveCode =
        errCode || (renewRes.status === 404 ? 'LICENSE_NOT_FOUND' : 'LICENSE_REVOKED');
      const humanReason =
        renewRes.status === 404 || errCode === 'NOT_FOUND' || errCode === 'LICENSE_NOT_FOUND'
          ? `License ${licKeyLabel}${bizLabel} does not exist (or was deleted) on License Authority ${targetUrl}. Local activation revoked — please activate with a valid commercial license.`
          : `License ${licKeyLabel}${bizLabel} is no longer authorized on ${targetUrl} (${effectiveCode}: ${renewJson?.error || 'Access revoked'}).`;
      return invalidateNow(effectiveCode, humanReason);
    }

    if (renewRes.ok && renewJson?.success && renewJson?.data?.leaseArtifact) {
      params.licenseCache.saveLease(renewJson.data.leaseArtifact);

      // Also sync updated license artifact (plan/seats/features/syncToken) via /validate
      try {
        const valRes = await fetch(`${targetUrl}/api/v1/licensing/validate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            licenseId: cachedLicense.payload.license_id,
            deviceId: params.localDeviceId
          }),
          signal: AbortSignal.timeout(3500)
        });
        if (valRes.status === 404) {
          return invalidateNow(
            'LICENSE_NOT_FOUND',
            `License ${licKeyLabel}${bizLabel} was not found on License Authority ${targetUrl}.`
          );
        }
        if (valRes.ok) {
          const valJson = await valRes.json();
          const st = valJson?.data?.status;
          if (st && st !== 'ACTIVE') {
            return invalidateNow(
              `LICENSE_${st}`,
              `License ${licKeyLabel}${bizLabel} status is ${st} on License Authority ${targetUrl}.`
            );
          }
          if (valJson?.data?.licenseArtifact) {
            params.licenseCache.saveLicense(valJson.data.licenseArtifact);
            if (valJson.data.syncToken) {
              params.licenseCache.saveSyncToken(valJson.data.syncToken);
            }
            params.onArtifactRefreshed?.(valJson.data.licenseArtifact, valJson.data.syncToken);
          }
        }
      } catch {
        // Non-fatal if /validate timed out right after /lease/renew succeeded
      }

      const validUntilStr = new Date(renewJson.data.leaseArtifact.payload.valid_until).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });

      return {
        onlineReachable: true,
        renewed: true,
        invalidated: false,
        authorityUrl: targetUrl,
        statusCode: 'ACTIVE',
        checkedAt,
        message: `Verified online with ${targetUrl} — license active & lease renewed until ${validUntilStr}.`
      };
    }

    return {
      onlineReachable: true,
      renewed: false,
      invalidated: false,
      authorityUrl: targetUrl,
      statusCode: errCode || `HTTP_${renewRes.status}`,
      checkedAt,
      message: renewJson?.error || `Authority returned HTTP ${renewRes.status} during lease check.`
    };
  } catch {
    return {
      onlineReachable: false,
      renewed: false,
      invalidated: false,
      authorityUrl: targetUrl,
      statusCode: 'OFFLINE_TIMEOUT',
      checkedAt,
      message: `Connection to ${targetUrl} timed out during lease check. Operating on signed offline lease.`
    };
  }
}
