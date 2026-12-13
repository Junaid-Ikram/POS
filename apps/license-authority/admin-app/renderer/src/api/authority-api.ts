const SESSION_STORAGE_KEY = 'billmate_admin_session_token';
const LEGACY_TOKEN_KEY = 'billmate_admin_secret_token';
const SERVER_URL_KEY = 'billmate_admin_server_url';

let onUnauthorizedListener: (() => void) | null = null;

export function setOnAdminUnauthorized(cb: (() => void) | null): void {
  onUnauthorizedListener = cb;
}

export function resolveDefaultServerOrigin(): string {
  try {
    const saved = localStorage.getItem(SERVER_URL_KEY);
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, '');
    }
    if (
      typeof window !== 'undefined' &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
      window.location.port !== '5173'
    ) {
      return window.location.origin.replace(/\/+$/, '');
    }
  } catch {
    /* fallback */
  }
  return 'http://161.97.163.157:4000';
}

function getServerBaseUrl(): string {
  return `${resolveDefaultServerOrigin()}/api/v1/licensing`;
}

export function getStoredAdminToken(): string {
  try {
    const sess = sessionStorage.getItem(SESSION_STORAGE_KEY) || localStorage.getItem(SESSION_STORAGE_KEY);
    if (sess && sess.trim()) return sess.trim();
    const customApi = localStorage.getItem(LEGACY_TOKEN_KEY);
    // Never auto-inject the retired insecure default token
    if (customApi && customApi.trim() && customApi.trim() !== 'bmt_admin_secret_token_2026') {
      return customApi.trim();
    }
  } catch {
    /* fallback */
  }
  return '';
}

export async function persistAdminSessionToken(token: string, rememberSession: boolean = true): Promise<void> {
  const clean = token.trim();
  try {
    if (clean) {
      sessionStorage.setItem(SESSION_STORAGE_KEY, clean);
      if (rememberSession) {
        localStorage.setItem(SESSION_STORAGE_KEY, clean);
      }
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
    localStorage.removeItem(LEGACY_TOKEN_KEY);
  } catch {
    /* ignore */
  }
  const win = typeof window !== 'undefined' ? (window as any) : null;
  if (win?.licenseAuthority?.setConfig) {
    await win.licenseAuthority.setConfig({ adminToken: clean }).catch(() => {});
  }
}

async function fetchAdmin<T>(
  endpoint: string,
  method: string = 'GET',
  body?: any,
  skipUnauthorizedHook: boolean = false
): Promise<T> {
  const win = typeof window !== 'undefined' ? (window as any) : null;
  if (win?.licenseAuthority?.request) {
    try {
      return await win.licenseAuthority.request(endpoint, method, body);
    } catch (ipcErr: any) {
      if (!skipUnauthorizedHook && (ipcErr?.status === 401 || String(ipcErr?.message || '').includes('401') || String(ipcErr?.message || '').includes('Authentication required'))) {
        onUnauthorizedListener?.();
      }
      throw ipcErr;
    }
  }

  const baseUrl = getServerBaseUrl();
  const token = getStoredAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    const serverHost = baseUrl.replace(/\/api\/v1\/licensing$/, '');
    const netErr: any = new Error(`Cannot reach License Authority Server at ${serverHost}. Verify the server URL and network connection.`);
    netErr.code = 'NETWORK_ERROR';
    throw netErr;
  }

  let json: any = null;
  try {
    json = await response.json();
  } catch {
    const parseErr: any = new Error(`Authority Server returned an invalid response (HTTP ${response.status}).`);
    parseErr.code = `HTTP_${response.status}`;
    throw parseErr;
  }

  if (!response.ok || !json?.success) {
    if (response.status === 401 && !skipUnauthorizedHook) {
      onUnauthorizedListener?.();
    }
    const message = json?.error || `HTTP ${response.status}: Failed to communicate with Authority Server.`;
    const apiErr: any = new Error(message);
    apiErr.code = json?.code || `HTTP_${response.status}`;
    apiErr.status = response.status;
    throw apiErr;
  }

  return json.data !== undefined ? json.data : json;
}

export const AuthorityApiClient = {
  // Authentication & RBAC Team Management
  getAuthStatus: () =>
    fetchAdmin<{ initialized: boolean; requiresSetupKey: boolean; vpsMode: boolean }>('/admin/auth/status', 'GET', undefined, true),
  setupInitialAdmin: async (dto: { username: string; fullName?: string; password: string; setupKey?: string }) => {
    const res = await fetchAdmin<{ user: any; token: string; expiresAt: string }>('/admin/auth/setup', 'POST', dto, true);
    if (res?.token) await persistAdminSessionToken(res.token);
    return res;
  },
  login: async (username: string, password: string, rememberSession: boolean = true) => {
    const res = await fetchAdmin<{ user: any; token: string; expiresAt: string }>('/admin/auth/login', 'POST', { username, password }, true);
    if (res?.token) await persistAdminSessionToken(res.token, rememberSession);
    return res;
  },
  logout: async () => {
    try {
      await fetchAdmin('/admin/auth/logout', 'POST', {}, true);
    } catch {
      /* ignore network/expired errors on logout */
    }
    await persistAdminSessionToken('');
  },
  getMe: () =>
    fetchAdmin<{ actor: string; userId: string | null; role: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR'; authMode: string }>(
      '/admin/auth/me',
      'GET',
      undefined,
      true
    ),
  changePassword: (currentPassword: string, newPassword: string) =>
    fetchAdmin<{ message: string }>('/admin/auth/change-password', 'POST', { currentPassword, newPassword }),
  listAdminUsers: () => fetchAdmin<any[]>('/admin/auth/users'),
  createAdminUser: (dto: { username: string; fullName: string; password: string; role: 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR' }) =>
    fetchAdmin<any>('/admin/auth/users', 'POST', dto),
  deleteAdminUser: (id: string) => fetchAdmin<any>(`/admin/auth/users/${id}`, 'DELETE'),

  // Core Licensing & Terminal Operations
  getOverview: () => fetchAdmin<any>('/admin/overview'),
  getLicenses: () => fetchAdmin<any[]>('/admin/licenses'),
  createLicense: (dto: any) => fetchAdmin<any>('/admin/licenses', 'POST', dto),
  updateLicense: (id: string, dto: any) => fetchAdmin<any>(`/admin/licenses/${id}`, 'PUT', dto),
  deleteLicense: (id: string, force: boolean = false) =>
    fetchAdmin<any>(`/admin/licenses/${id}${force ? '?force=true' : ''}`, 'DELETE'),
  setLicenseStatus: (id: string, status: string) =>
    fetchAdmin<any>(`/admin/licenses/${id}/status`, 'POST', { status }),
  getDevices: () => fetchAdmin<any[]>('/admin/devices'),
  deactivateDevice: (licenseId: string, deviceId: string) =>
    fetchAdmin<any>('/admin/devices/deactivate', 'POST', { licenseId, deviceId }),
  getEmergencyUnlockCode: (licenseId: string, deviceId: string, counter: number = 1, daysTier: 7 | 14 | 30 = 7) =>
    fetchAdmin<any>('/admin/devices/emergency-unlock', 'POST', { licenseId, deviceId, counter, daysTier }),
  generateOfflineActivationBundle: (dto: {
    licenseIdOrKey: string;
    activationRequestCode?: string;
    deviceId?: string;
    deviceName?: string;
    platform?: string;
    appVersion?: string;
  }) => fetchAdmin<any>('/admin/offline-activate', 'POST', dto),
  approveAirgapChallenge: (dto: { encodedChallenge: string; approvedDays?: 7 | 14 | 30; notes?: string }) =>
    fetchAdmin<any>('/admin/airgap/approve', 'POST', dto),

  // Customer Issue Management, Security Violations, Conflicts, Backups & Remote Inspection Grants
  getIssues: (filters?: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    if (filters) {
      for (const [k, v] of Object.entries(filters)) {
        if (v && v !== 'ALL') params.set(k, v);
      }
    }
    const qs = params.toString();
    return fetchAdmin<any[]>(`/admin/issues${qs ? `?${qs}` : ''}`);
  },
  getIssueDetails: (issueId: string) => fetchAdmin<any>(`/admin/issues/${encodeURIComponent(issueId)}`),
  updateIssue: (
    issueId: string,
    dto: {
      status?: string;
      assignedTo?: string;
      internalNote?: string;
      resolutionNotes?: string;
      requestExtraDiagnostics?: boolean;
    }
  ) => fetchAdmin<any>(`/admin/issues/${encodeURIComponent(issueId)}`, 'PATCH', dto),
  getSecurityEvents: (licenseId?: string) =>
    fetchAdmin<any[]>(`/admin/security-events${licenseId ? `?licenseId=${encodeURIComponent(licenseId)}` : ''}`),
  getSyncConflicts: (licenseId?: string) =>
    fetchAdmin<any[]>(`/admin/conflicts${licenseId ? `?licenseId=${encodeURIComponent(licenseId)}` : ''}`),
  getBackupTelemetry: (licenseId?: string) =>
    fetchAdmin<any[]>(`/admin/backups${licenseId ? `?licenseId=${encodeURIComponent(licenseId)}` : ''}`),
  listRemoteDiagnosticGrants: (licenseId?: string) =>
    fetchAdmin<any[]>(`/admin/remote-inspect${licenseId ? `?licenseId=${encodeURIComponent(licenseId)}` : ''}`),
  createRemoteDiagnosticGrant: (dto: {
    licenseId: string;
    deviceId: string;
    grantMode?: 'FULL_SQLITE_PULL' | 'SCOPED_TABLES';
    allowedTables?: string[];
    reason: string;
    ttlMinutes?: number;
  }) => fetchAdmin<any>('/admin/remote-inspect', 'POST', dto),
  getRemoteGrantTables: (grantId: string) =>
    fetchAdmin<{
      grantId: string;
      hasSqliteBinary: boolean;
      sqliteSizeBytes: number | null;
      dbIdentityId: string | null;
      databaseIntegrity: any;
      tables: Array<{
        name: string;
        totalCount: number;
        primaryKeyColumn?: string | null;
        editable?: boolean;
        columns: string[];
        rows: Record<string, unknown>[];
      }>;
    }>(`/admin/remote-inspect/${encodeURIComponent(grantId)}/tables`),
  pushInlineGrantTableEdits: (
    grantId: string,
    dto: {
      scope: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
      preserveRecentTransactions: boolean;
      reason: string;
      mutations: Array<{
        op: 'UPDATE' | 'DELETE';
        table: string;
        rowid?: number;
        matchColumn?: string;
        matchValue?: string | number | null;
        changes?: Record<string, string | number | null>;
      }>;
    }
  ) =>
    fetchAdmin<any>(
      `/admin/remote-inspect/${encodeURIComponent(grantId)}/push-inline-edits`,
      'POST',
      dto
    ),
  downloadRemoteGrantSqlite: async (grantId: string, suggestedFileName?: string): Promise<void> => {
    const baseUrl = getServerBaseUrl();
    const token = getStoredAdminToken();
    const res = await fetch(`${baseUrl}/admin/remote-inspect/${encodeURIComponent(grantId)}/download-sqlite`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!res.ok) {
      let msg = `Download failed (HTTP ${res.status})`;
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedFileName || `billmate-customer-${grantId}.sqlite`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  listRemoteDbRepairs: (licenseId?: string) =>
    fetchAdmin<any[]>(`/admin/remote-repairs${licenseId ? `?licenseId=${encodeURIComponent(licenseId)}` : ''}`),
  pushRemoteDbRepair: (dto: {
    licenseId: string;
    targetDeviceId: string;
    scope: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
    preserveRecentTransactions: boolean;
    sourceGrantId?: string;
    reason: string;
    sqliteBase64: string;
  }) => fetchAdmin<any>('/admin/remote-repairs', 'POST', dto),
  getPublishedUpdates: () => fetchAdmin<any[]>('/admin/updates'),
  publishSoftwareUpdate: (dto: {
    version: string;
    channel: 'stable' | 'beta';
    mandatory?: boolean;
    fileName: string;
    fileBase64: string;
    releaseNotes: {
      summary: string;
      features?: string[];
      fixes?: string[];
    };
  }) => fetchAdmin<any>('/admin/updates/publish', 'POST', dto),

  // Keys, Audit, Sync & Connection Config
  getSyncStatus: () => fetchAdmin<any>('/admin/sync-status'),
  getSigningKeys: () => fetchAdmin<any[]>('/admin/keys'),
  rotateSigningKey: (newKid: string) => fetchAdmin<any>('/admin/keys/rotate', 'POST', { newKid }),
  getAuditLogs: () => fetchAdmin<any[]>('/admin/audit'),
  getCustomers: () => fetchAdmin<any[]>('/admin/customers'),
  createCustomer: (dto: { name: string; email: string; phone: string; city: string }) =>
    fetchAdmin<any>('/admin/customers', 'POST', dto),
  updateCustomer: (id: string, dto: any) => fetchAdmin<any>(`/admin/customers/${id}`, 'PUT', dto),
  deleteCustomer: (id: string, force: boolean = false) =>
    fetchAdmin<any>(`/admin/customers/${id}${force ? '?force=true' : ''}`, 'DELETE'),
  getBusinesses: () => fetchAdmin<any[]>('/admin/businesses'),
  createBusiness: (dto: { customerId: string; name: string; vertical: string }) =>
    fetchAdmin<any>('/admin/businesses', 'POST', dto),
  updateBusiness: (id: string, dto: any) => fetchAdmin<any>(`/admin/businesses/${id}`, 'PUT', dto),
  deleteBusiness: (id: string, force: boolean = false) =>
    fetchAdmin<any>(`/admin/businesses/${id}${force ? '?force=true' : ''}`, 'DELETE'),

  getConnectionConfig: async () => {
    const win = typeof window !== 'undefined' ? (window as any) : null;
    if (win?.licenseAuthority?.getConfig) {
      return win.licenseAuthority.getConfig();
    }
    return {
      authorityUrl: resolveDefaultServerOrigin(),
      adminToken: getStoredAdminToken()
    };
  },
  setConnectionConfig: async (authorityUrl: string, adminToken?: string) => {
    let cleanUrl = authorityUrl.trim().replace(/\/+$/, '');
    if (cleanUrl && !cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      cleanUrl = `http://${cleanUrl}`;
    }
    try {
      localStorage.setItem(SERVER_URL_KEY, cleanUrl || resolveDefaultServerOrigin());
    } catch {
      /* ignore */
    }
    if (adminToken !== undefined) {
      await persistAdminSessionToken(adminToken);
    }
    const win = typeof window !== 'undefined' ? (window as any) : null;
    if (win?.licenseAuthority?.setConfig) {
      return win.licenseAuthority.setConfig({
        authorityUrl: cleanUrl,
        ...(adminToken !== undefined ? { adminToken: adminToken.trim() } : {})
      });
    }
    return { authorityUrl: cleanUrl, adminToken: getStoredAdminToken() };
  }
};
