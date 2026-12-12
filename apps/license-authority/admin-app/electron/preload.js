const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('authorityBridge', {
  getOverview: () => ipcRenderer.invoke('auth:getOverview'),
  getLicenses: () => ipcRenderer.invoke('auth:getLicenses'),
  createLicense: (dto) => ipcRenderer.invoke('auth:createLicense', dto),
  setLicenseStatus: (id, status) => ipcRenderer.invoke('auth:setLicenseStatus', id, status),
  updateLicense: (id, dto) => ipcRenderer.invoke('auth:updateLicense', id, dto),
  deleteLicense: (id, force) => ipcRenderer.invoke('auth:deleteLicense', id, force),
  getDevices: () => ipcRenderer.invoke('auth:getDevices'),
  deactivateDevice: (licenseId, deviceId) => ipcRenderer.invoke('auth:deactivateDevice', licenseId, deviceId),
  getEmergencyUnlockCode: (licenseId, deviceId) => ipcRenderer.invoke('auth:getEmergencyUnlockCode', licenseId, deviceId),
  getSigningKeys: () => ipcRenderer.invoke('auth:getSigningKeys'),
  rotateSigningKey: (newKid) => ipcRenderer.invoke('auth:rotateSigningKey', newKid),
  getAuditLogs: () => ipcRenderer.invoke('auth:getAuditLogs'),
  getCustomers: () => ipcRenderer.invoke('auth:getCustomers'),
  createCustomer: (dto) => ipcRenderer.invoke('auth:createCustomer', dto),
  updateCustomer: (id, dto) => ipcRenderer.invoke('auth:updateCustomer', id, dto),
  deleteCustomer: (id, force) => ipcRenderer.invoke('auth:deleteCustomer', id, force),
  getBusinesses: () => ipcRenderer.invoke('auth:getBusinesses'),
  createBusiness: (dto) => ipcRenderer.invoke('auth:createBusiness', dto),
  updateBusiness: (id, dto) => ipcRenderer.invoke('auth:updateBusiness', id, dto),
  deleteBusiness: (id, force) => ipcRenderer.invoke('auth:deleteBusiness', id, force),
  getSyncStatus: () => ipcRenderer.invoke('auth:getSyncStatus'),
  getConnectionConfig: () => ipcRenderer.invoke('auth:getConnectionConfig'),
  setConnectionConfig: (authorityUrl, adminToken) => ipcRenderer.invoke('auth:setConnectionConfig', authorityUrl, adminToken),
  copyText: (text) => ipcRenderer.invoke('auth:copyText', text)
});
