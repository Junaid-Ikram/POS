import { EntitlementChecker, type LicensePayload } from '../../../../packages/licensing-client/src/index.ts';

export interface CloudSession {
  userId: string;
  businessId: string;
  licenseId: string;
}

interface CachedEntitlement {
  checker: EntitlementChecker;
  cachedAt: number;
}

const ENTITLEMENT_CACHE = new Map<string, CachedEntitlement>();
const CACHE_TTL_MS = 300000; // 5-minute cache TTL

/**
 * Server-side entitlement validation middleware for Billmate Cloud.
 * Strictly queries the Authority Server and enforces plan/feature boundaries.
 */
export async function resolveServerEntitlements(
  session: CloudSession,
  authorityServerUrl: string = process.env.BILLMATE_AUTHORITY_URL || 'http://localhost:4000'
): Promise<EntitlementChecker> {
  const cacheKey = `${session.businessId}:${session.licenseId}`;
  const now = Date.now();

  // Check TTL cache
  const cached = ENTITLEMENT_CACHE.get(cacheKey);
  if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
    return cached.checker;
  }

  // Authoritative server-to-server query
  const response = await fetch(`${authorityServerUrl}/api/v1/licensing/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      licenseId: session.licenseId,
      deviceId: `cloud_node_${session.businessId}`
    })
  });

  if (!response.ok) {
    throw new Error('Authority server rejected cloud entitlement validation.');
  }

  const result = await response.json();
  if (!result.success || result.data?.status !== 'ACTIVE') {
    throw new Error(`Commercial license is ${result.data?.status || 'INACTIVE'}.`);
  }

  // Construct verified payload from authoritative response
  const validatedPayload: LicensePayload = {
    schema_version: 1,
    license_id: session.licenseId,
    license_key: 'BMT-AUTHORITY-VALIDATED',
    product: 'billmate',
    customer_id: session.userId,
    business_id: session.businessId,
    plan: result.data.plan || 'professional',
    status: 'ACTIVE',
    issued_at: new Date().toISOString(),
    expires_at: result.data.validatedUntil || new Date(now + 86400000 * 30).toISOString(),
    max_devices: result.data.maxDevices || 10,
    max_branches: result.data.maxBranches || 3,
    max_users: result.data.maxUsers || 20,
    features: result.data.features || ['pos', 'inventory', 'reports', 'multi_branch', 'purchasing'],
    offline_grace_days: 30
  };

  const checker = new EntitlementChecker(validatedPayload);
  ENTITLEMENT_CACHE.set(cacheKey, { checker, cachedAt: now });

  return checker;
}

export function clearEntitlementCache(businessId: string, licenseId: string): void {
  ENTITLEMENT_CACHE.delete(`${businessId}:${licenseId}`);
}
