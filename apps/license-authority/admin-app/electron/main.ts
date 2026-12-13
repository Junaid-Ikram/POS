import { app, BrowserWindow, Menu, clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';

let mainWindow: BrowserWindow | null = null;

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'authority-workstation-config.json');
}

function loadWorkstationConfig(): { authorityUrl: string; adminToken: string } {
  const defaults = {
    authorityUrl: process.env.BILLMATE_AUTHORITY_URL || 'http://161.97.163.157:4000',
    adminToken: process.env.BILLMATE_ADMIN_TOKEN || ''
  };
  try {
    const cfgPath = getConfigPath();
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      return {
        authorityUrl: (parsed.authorityUrl || defaults.authorityUrl).replace(/\/+$/, ''),
        adminToken: typeof parsed.adminToken === 'string' ? parsed.adminToken : defaults.adminToken
      };
    }
  } catch {
    /* fallback */
  }
  return defaults;
}

let activeConfig = {
  authorityUrl: process.env.BILLMATE_AUTHORITY_URL || 'http://161.97.163.157:4000',
  adminToken: process.env.BILLMATE_ADMIN_TOKEN || ''
};

function createWindow() {
  Menu.setApplicationMenu(null);
  const iconCandidate = path.join(__dirname, '../build/icon.ico');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1120,
    minHeight: 720,
    title: 'Billmate License Control Center — Sovereign Authority Workstation',
    icon: fs.existsSync(iconCandidate) ? iconCandidate : undefined,
    autoHideMenuBar: true,
    backgroundColor: '#090d16',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.setMenuBarVisibility(false);

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const builtDistIndex = path.join(__dirname, '../dist/index.html');
    const fallbackIndex = path.join(__dirname, '../renderer/index.html');
    mainWindow.loadFile(fs.existsSync(builtDistIndex) ? builtDistIndex : fallbackIndex);
  }
}

// Helper to make authenticated requests to License Authority Server API
async function apiRequest<T>(endpoint: string, method: string = 'GET', body?: any): Promise<T> {
  const normalizedEndpoint = endpoint.startsWith('/api/')
    ? endpoint
    : `/api/v1/licensing${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const url = `${activeConfig.authorityUrl}${normalizedEndpoint}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (activeConfig.adminToken) {
    headers['Authorization'] = `Bearer ${activeConfig.adminToken}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new Error(`Cannot reach License Authority Server at ${activeConfig.authorityUrl}. Ensure the server is running.`);
  }

  let data: any = null;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Authority Server returned a non-JSON response (HTTP ${response.status}).`);
  }
  if (!response.ok || !data?.success) {
    const err: any = new Error(data?.error || `Authority API returned status ${response.status}`);
    err.code = data?.code || `HTTP_${response.status}`;
    err.status = response.status;
    throw err;
  }
  return data.data !== undefined ? data.data : data;
}

// Generic authenticated API proxy + backward-compatible named channels
ipcMain.handle('auth:request', async (_event: IpcMainInvokeEvent, endpoint: string, method: string = 'GET', body?: any) => {
  return apiRequest(endpoint, method, body);
});

ipcMain.handle('auth:getOverview', async () => apiRequest('/api/v1/licensing/admin/overview'));
ipcMain.handle('auth:getLicenses', async () => apiRequest('/api/v1/licensing/admin/licenses'));
ipcMain.handle('auth:createLicense', async (_e: IpcMainInvokeEvent, dto: any) => apiRequest('/api/v1/licensing/admin/licenses', 'POST', dto));
ipcMain.handle('auth:setLicenseStatus', async (_e: IpcMainInvokeEvent, id: string, status: any) => apiRequest(`/api/v1/licensing/admin/licenses/${id}/status`, 'POST', { status }));
ipcMain.handle('auth:getDevices', async () => apiRequest('/api/v1/licensing/admin/devices'));
ipcMain.handle('auth:deactivateDevice', async (_e: IpcMainInvokeEvent, licenseId: string, deviceId: string) => apiRequest('/api/v1/licensing/admin/devices/deactivate', 'POST', { licenseId, deviceId }));
ipcMain.handle('auth:getSigningKeys', async () => apiRequest('/api/v1/licensing/admin/keys'));
ipcMain.handle('auth:rotateSigningKey', async (_e: IpcMainInvokeEvent, newKid: string) => apiRequest('/api/v1/licensing/admin/keys/rotate', 'POST', { newKid }));
ipcMain.handle('auth:getAuditLogs', async () => apiRequest('/api/v1/licensing/admin/audit'));
ipcMain.handle('auth:getCustomers', async () => apiRequest('/api/v1/licensing/admin/customers'));
ipcMain.handle('auth:createCustomer', async (_e: IpcMainInvokeEvent, dto: any) => apiRequest('/api/v1/licensing/admin/customers', 'POST', dto));
ipcMain.handle('auth:getBusinesses', async () => apiRequest('/api/v1/licensing/admin/businesses'));
ipcMain.handle('auth:createBusiness', async (_e: IpcMainInvokeEvent, dto: any) => apiRequest('/api/v1/licensing/admin/businesses', 'POST', dto));
ipcMain.handle('auth:updateCustomer', async (_e: IpcMainInvokeEvent, id: string, dto: any) => apiRequest(`/api/v1/licensing/admin/customers/${id}`, 'PUT', dto));
ipcMain.handle('auth:deleteCustomer', async (_e: IpcMainInvokeEvent, id: string, force?: boolean) => apiRequest(`/api/v1/licensing/admin/customers/${id}${force ? '?force=true' : ''}`, 'DELETE'));
ipcMain.handle('auth:updateBusiness', async (_e: IpcMainInvokeEvent, id: string, dto: any) => apiRequest(`/api/v1/licensing/admin/businesses/${id}`, 'PUT', dto));
ipcMain.handle('auth:deleteBusiness', async (_e: IpcMainInvokeEvent, id: string, force?: boolean) => apiRequest(`/api/v1/licensing/admin/businesses/${id}${force ? '?force=true' : ''}`, 'DELETE'));
ipcMain.handle('auth:updateLicense', async (_e: IpcMainInvokeEvent, id: string, dto: any) => apiRequest(`/api/v1/licensing/admin/licenses/${id}`, 'PUT', dto));
ipcMain.handle('auth:deleteLicense', async (_e: IpcMainInvokeEvent, id: string, force?: boolean) => apiRequest(`/api/v1/licensing/admin/licenses/${id}${force ? '?force=true' : ''}`, 'DELETE'));
ipcMain.handle('auth:getEmergencyUnlockCode', async (_e: IpcMainInvokeEvent, licenseId: string, deviceId: string) => apiRequest('/api/v1/licensing/admin/devices/emergency-unlock', 'POST', { licenseId, deviceId }));
ipcMain.handle('auth:getSyncStatus', async () => apiRequest('/api/v1/licensing/admin/sync-status'));

ipcMain.handle('auth:copyText', async (_event: IpcMainInvokeEvent, text: string) => {
  clipboard.writeText(String(text || ''));
  return { success: true };
});

ipcMain.handle('auth:getConfig', async () => {
  return activeConfig;
});

ipcMain.handle('auth:setConfig', async (_event: IpcMainInvokeEvent, next: { authorityUrl?: string; adminToken?: string }) => {
  if (next?.authorityUrl !== undefined && next.authorityUrl.trim()) {
    let clean = next.authorityUrl.trim().replace(/\/+$/, '');
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) clean = `http://${clean}`;
    activeConfig.authorityUrl = clean;
  }
  if (next?.adminToken !== undefined) {
    activeConfig.adminToken = next.adminToken.trim();
  }
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(activeConfig, null, 2), 'utf-8');
  } catch {
    /* ignore */
  }
  return activeConfig;
});

app.whenReady().then(() => {
  activeConfig = loadWorkstationConfig();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
