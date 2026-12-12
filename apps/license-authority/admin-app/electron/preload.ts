import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('licenseAuthority', {
  request: (endpoint: string, method?: string, body?: any) =>
    ipcRenderer.invoke('auth:request', endpoint, method, body),
  getOverview: () => ipcRenderer.invoke('auth:getOverview'),
  getLicenses: () => ipcRenderer.invoke('auth:getLicenses'),
  createLicense: (dto: any) => ipcRenderer.invoke('auth:createLicense', dto),
  setLicenseStatus: (id: string, status: string) => ipcRenderer.invoke('auth:setLicenseStatus', id, status),
  getDevices: () => ipcRenderer.invoke('auth:getDevices'),
  deactivateDevice: (licenseId: string, deviceId: string) => ipcRenderer.invoke('auth:deactivateDevice', licenseId, deviceId),
  getSigningKeys: () => ipcRenderer.invoke('auth:getSigningKeys'),
  rotateSigningKey: (newKid: string) => ipcRenderer.invoke('auth:rotateSigningKey', newKid),
  getAuditLogs: () => ipcRenderer.invoke('auth:getAuditLogs'),
  getCustomers: () => ipcRenderer.invoke('auth:getCustomers'),
  createCustomer: (dto: any) => ipcRenderer.invoke('auth:createCustomer', dto),
  updateCustomer: (id: string, dto: any) => ipcRenderer.invoke('auth:updateCustomer', id, dto),
  deleteCustomer: (id: string, force?: boolean) => ipcRenderer.invoke('auth:deleteCustomer', id, force),
  getBusinesses: () => ipcRenderer.invoke('auth:getBusinesses'),
  createBusiness: (dto: any) => ipcRenderer.invoke('auth:createBusiness', dto),
  updateBusiness: (id: string, dto: any) => ipcRenderer.invoke('auth:updateBusiness', id, dto),
  deleteBusiness: (id: string, force?: boolean) => ipcRenderer.invoke('auth:deleteBusiness', id, force),
  updateLicense: (id: string, dto: any) => ipcRenderer.invoke('auth:updateLicense', id, dto),
  deleteLicense: (id: string, force?: boolean) => ipcRenderer.invoke('auth:deleteLicense', id, force),
  getEmergencyUnlockCode: (licenseId: string, deviceId: string) => ipcRenderer.invoke('auth:getEmergencyUnlockCode', licenseId, deviceId),
  getSyncStatus: () => ipcRenderer.invoke('auth:getSyncStatus'),
  copyText: (text: string) => ipcRenderer.invoke('auth:copyText', text),
  getConfig: () => ipcRenderer.invoke('auth:getConfig'),
  setConfig: (cfg: any) => ipcRenderer.invoke('auth:setConfig', cfg)
});
