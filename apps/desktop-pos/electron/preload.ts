import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('billmateLicensing', {
  getLicenseStatus: () => ipcRenderer.invoke('pos:getLicenseStatus'),
  getLeaseStatus: () => ipcRenderer.invoke('pos:licensing:getLeaseStatus'),
  renewLeaseNow: (customAuthorityUrl?: string) => ipcRenderer.invoke('pos:licensing:renewLeaseNow', customAuthorityUrl),
  deactivateLocal: (reason?: string) => ipcRenderer.invoke('pos:licensing:deactivateLocal', reason),
  emergencyUnlock: (code: string) => ipcRenderer.invoke('pos:licensing:emergencyUnlock', code),
  redeemAirgapPin: (code: string) => ipcRenderer.invoke('pos:licensing:redeemAirgapPin', code),
  getOrCreateAirgapChallenge: (opts?: any) => ipcRenderer.invoke('pos:licensing:getOrCreateAirgapChallenge', opts),
  getOfflineActivationRequest: (opts?: any) => ipcRenderer.invoke('pos:licensing:getOfflineActivationRequest', opts),
  activateOfflineBundle: (rawBundleText: string) => ipcRenderer.invoke('pos:licensing:activateOfflineBundle', rawBundleText),
  importOfflineActivationFile: () => ipcRenderer.invoke('pos:licensing:importOfflineActivationFile'),
  updateArtifact: (artifact: any, syncToken?: string) => ipcRenderer.invoke('pos:licensing:updateArtifact', artifact, syncToken),
  getAuthorityUrl: () => ipcRenderer.invoke('pos:licensing:getAuthorityUrl'),
  checkServerHealth: (url?: string) => ipcRenderer.invoke('pos:licensing:checkServerHealth', url),
  discoverServer: () => ipcRenderer.invoke('pos:licensing:discoverServer'),
  setAuthorityUrl: (url: string) => ipcRenderer.invoke('pos:licensing:setAuthorityUrl', url),
  activateLicense: (activationCode: string, deviceName: string, authorityUrl?: string) =>
    ipcRenderer.invoke('pos:activateLicense', activationCode, deviceName, authorityUrl),
  getDeviceInfo: () => ipcRenderer.invoke('pos:getDeviceInfo'),
  onLicenseRevoked: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('pos:license:revoked', handler);
    return () => ipcRenderer.removeListener('pos:license:revoked', handler);
  }
});

contextBridge.exposeInMainWorld('billmateAPI', {
  onboarding: {
    getStatus: () => ipcRenderer.invoke('pos:onboarding:getStatus'),
    complete: (payload: any) => ipcRenderer.invoke('pos:onboarding:complete', payload)
  },
  auth: {
    getUsers: () => ipcRenderer.invoke('pos:auth:getUsers'),
    loginWithPin: (userId: string, pin: string) => ipcRenderer.invoke('pos:auth:loginWithPin', userId, pin),
    createUser: (dto: any) => ipcRenderer.invoke('pos:auth:createUser', dto),
    updateUser: (id: string, dto: any) => ipcRenderer.invoke('pos:auth:updateUser', id, dto),
    resetPin: (userId: string, newPin: string, callerRole?: string) => ipcRenderer.invoke('pos:auth:resetPin', userId, newPin, callerRole),
    deleteUser: (userId: string, callerRole?: string) => ipcRenderer.invoke('pos:auth:deleteUser', userId, callerRole)
  },
  roles: {
    list: () => ipcRenderer.invoke('pos:roles:list'),
    create: (dto: any) => ipcRenderer.invoke('pos:roles:create', dto),
    delete: (roleId: string) => ipcRenderer.invoke('pos:roles:delete', roleId)
  },
  branches: {
    list: () => ipcRenderer.invoke('pos:branches:list'),
    create: (dto: any) => ipcRenderer.invoke('pos:branches:create', dto)
  },
  products: {
    lookupBarcode: (barcode: string, storeId?: string) => ipcRenderer.invoke('pos:products:lookupBarcode', barcode, storeId),
    search: (query: string, limit?: number, storeId?: string) => ipcRenderer.invoke('pos:products:search', query, limit, storeId),
    getById: (productId: string) => ipcRenderer.invoke('pos:products:getById', productId),
    listAll: (filters?: any) => ipcRenderer.invoke('pos:products:listAll', filters),
    create: (dto: any) => ipcRenderer.invoke('pos:products:create', dto),
    update: (id: string, dto: any) => ipcRenderer.invoke('pos:products:update', id, dto),
    delete: (id: string) => ipcRenderer.invoke('pos:products:delete', id),
    addVariant: (productId: string, variantDto: any) => ipcRenderer.invoke('pos:products:addVariant', productId, variantDto),
    deleteVariant: (productId: string, variantId: string) => ipcRenderer.invoke('pos:products:deleteVariant', productId, variantId),
    updateVariantStock: (productId: string, variantId: string, newStock: number) => ipcRenderer.invoke('pos:products:updateVariantStock', productId, variantId, newStock),
    bulkUpdateVariantStock: (productId: string, updates: any) => ipcRenderer.invoke('pos:products:bulkUpdateVariantStock', productId, updates),
    parseImportFile: (payload?: any) => ipcRenderer.invoke('pos:products:parseImportFile', payload),
    previewBulkImport: (payload: any) => ipcRenderer.invoke('pos:products:previewBulkImport', payload),
    commitBulkImport: (payload: any) => ipcRenderer.invoke('pos:products:commitBulkImport', payload),
    downloadImportTemplate: (payload?: any) => ipcRenderer.invoke('pos:products:downloadImportTemplate', payload),
    generateBarcode: (storeId?: string) => ipcRenderer.invoke('pos:products:generateBarcode', storeId),
    assignGeneratedBarcode: (productId: string, storeId?: string) => ipcRenderer.invoke('pos:products:assignGeneratedBarcode', productId, storeId),
    getLowStock: (threshold?: number, storeId?: string) => ipcRenderer.invoke('pos:products:getLowStock', threshold, storeId),
    getCategories: (storeId?: string) => ipcRenderer.invoke('pos:categories:list', storeId),
    createCategory: (dto: any) => ipcRenderer.invoke('pos:categories:create', dto),
    getBrands: (storeId?: string) => ipcRenderer.invoke('pos:brands:list', storeId),
    createBrand: (dto: any) => ipcRenderer.invoke('pos:brands:create', dto),
    getTaxRates: (storeId?: string) => ipcRenderer.invoke('pos:taxes:list', storeId),
    createTaxRate: (dto: any) => ipcRenderer.invoke('pos:taxes:create', dto),
    updateTaxRate: (id: string, dto: any) => ipcRenderer.invoke('pos:taxes:update', id, dto),
    deleteTaxRate: (id: string) => ipcRenderer.invoke('pos:taxes:delete', id)
  },
  sizing: {
    getCharts: (storeId?: string) => ipcRenderer.invoke('pos:sizing:list', storeId),
    saveChart: (chartDto: any) => ipcRenderer.invoke('pos:sizing:save', chartDto),
    deleteChart: (chartId: string) => ipcRenderer.invoke('pos:sizing:delete', chartId)
  },
  inventory: {
    adjustStock: (dto: any) => ipcRenderer.invoke('pos:inventory:adjustStock', dto),
    restockPurchase: (dto: any) => ipcRenderer.invoke('pos:inventory:restockPurchase', dto),
    transferStock: (dto: any) => ipcRenderer.invoke('pos:inventory:transferStock', dto),
    getBatches: (filters?: any) => ipcRenderer.invoke('pos:inventory:getBatches', filters),
    getExpiryAlerts: (storeId?: string, warningDays?: number) => ipcRenderer.invoke('pos:inventory:getExpiryAlerts', storeId, warningDays),
    getMovementLedger: (productId?: string, limit?: number, storeId?: string) => ipcRenderer.invoke('pos:inventory:getMovementLedger', productId, limit, storeId),
    setBatchRecallStatus: (batchId: string, isRecalled: boolean, reason?: string) => ipcRenderer.invoke('pos:inventory:setBatchRecallStatus', batchId, isRecalled, reason),
    getConflicts: (filters?: any) => ipcRenderer.invoke('pos:inventory:getConflicts', filters),
    getConflictAuditHistory: (conflictId?: string, storeId?: string) => ipcRenderer.invoke('pos:inventory:getConflictAuditHistory', conflictId, storeId),
    updateConflictStatus: (conflictId: string, status: string, actor?: any) => ipcRenderer.invoke('pos:inventory:updateConflictStatus', conflictId, status, actor),
    resolveConflict: (dto: any) => ipcRenderer.invoke('pos:inventory:resolveConflict', dto)
  },
  shifts: {
    getCurrent: (storeId: string, registerId: string) => ipcRenderer.invoke('pos:shifts:getCurrent', storeId, registerId),
    ensureDefault: (storeId: string, registerId: string, userId: string) => ipcRenderer.invoke('pos:shifts:ensureDefault', storeId, registerId, userId),
    openShift: (dto: any) => ipcRenderer.invoke('pos:shifts:openShift', dto),
    closeShift: (dto: any) => ipcRenderer.invoke('pos:shifts:closeShift', dto),
    addCashMovement: (dto: any) => ipcRenderer.invoke('pos:shifts:addCashMovement', dto)
  },
  sales: {
    createSale: (dto: any) => ipcRenderer.invoke('pos:sales:createSale', dto),
    getById: (saleId: string) => ipcRenderer.invoke('pos:sales:getById', saleId),
    getDetails: (saleId: string) => ipcRenderer.invoke('pos:sales:getDetails', saleId),
    search: (filters?: any) => ipcRenderer.invoke('pos:sales:search', filters),
    refund: (dto: any) => ipcRenderer.invoke('pos:sales:refund', dto)
  },
  customers: {
    search: (query: string, storeId?: string) => ipcRenderer.invoke('pos:customers:search', query, storeId),
    listAll: (search?: string, storeId?: string) => ipcRenderer.invoke('pos:customers:listAll', search, storeId),
    create: (dto: any) => ipcRenderer.invoke('pos:customers:create', dto),
    update: (id: string, dto: any) => ipcRenderer.invoke('pos:customers:update', id, dto),
    getById: (id: string) => ipcRenderer.invoke('pos:customers:getById', id),
    getLedger: (customerId: string, limit?: number) => ipcRenderer.invoke('pos:customers:getLedger', customerId, limit),
    recordPayment: (dto: any) => ipcRenderer.invoke('pos:customers:recordPayment', dto)
  },
  reports: {
    getDailySummary: (storeId?: string, startDate?: string, endDate?: string) => ipcRenderer.invoke('pos:reports:dailySummary', storeId, startDate, endDate),
    getProductPerformance: (storeId?: string, limit?: number) => ipcRenderer.invoke('pos:reports:productPerformance', storeId, limit),
    getHourlyVelocity: (storeId?: string, range?: string) => ipcRenderer.invoke('pos:reports:hourlyVelocity', storeId, range),
    getUdhaarAging: (storeId?: string) => ipcRenderer.invoke('pos:reports:udhaarAging', storeId),
    getInventoryValuation: (storeId?: string) => ipcRenderer.invoke('pos:reports:inventoryValuation', storeId)
  },
  settings: {
    get: (storeId?: string) => ipcRenderer.invoke('pos:settings:get', storeId),
    update: (storeId: string, dto: any) => ipcRenderer.invoke('pos:settings:update', storeId, dto)
  },
  hardware: {
    getConfig: () => ipcRenderer.invoke('pos:hardware:getConfig'),
    saveConfig: (config: any) => ipcRenderer.invoke('pos:hardware:saveConfig', config),
    printReceipt: (receiptData: any) => ipcRenderer.invoke('pos:hardware:printReceipt', receiptData),
    printBarcodeStickers: (payload: any) => ipcRenderer.invoke('pos:hardware:printBarcodeStickers', payload),
    listPrinters: () => ipcRenderer.invoke('pos:hardware:listPrinters'),
    testPrint: (storeName?: string) => ipcRenderer.invoke('pos:hardware:testPrint', storeName),
    kickDrawer: (pin?: 0 | 1) => ipcRenderer.invoke('pos:hardware:kickDrawer', pin),
    getScaleWeight: () => ipcRenderer.invoke('pos:hardware:getScaleWeight'),
    injectScaleWeight: (weightKg: number) => ipcRenderer.invoke('pos:hardware:injectScaleWeight', weightKg),
    updateCustomerDisplay: (type: string, payload: any) => ipcRenderer.invoke('pos:hardware:updateCustomerDisplay', type, payload)
  },
  restaurant: {
    getFloors: (storeId?: string) => ipcRenderer.invoke('pos:restaurant:getFloors', storeId),
    saveFloor: (floorDto: any) => ipcRenderer.invoke('pos:restaurant:saveFloor', floorDto),
    deleteFloor: (floorId: string) => ipcRenderer.invoke('pos:restaurant:deleteFloor', floorId),
    getTables: (floorId?: string, storeId?: string) => ipcRenderer.invoke('pos:restaurant:getTables', floorId, storeId),
    saveTable: (tableDto: any) => ipcRenderer.invoke('pos:restaurant:saveTable', tableDto),
    deleteTable: (tableId: string) => ipcRenderer.invoke('pos:restaurant:deleteTable', tableId),
    updateTableStatus: (tableId: string, status: string) => ipcRenderer.invoke('pos:restaurant:updateTableStatus', tableId, status),
    createKOT: (dto: any) => ipcRenderer.invoke('pos:restaurant:createKOT', dto),
    getTableOrder: (tableId: string) => ipcRenderer.invoke('pos:restaurant:getTableOrder', tableId),
    mergeTables: (sourceTableId: string, targetTableId: string) => ipcRenderer.invoke('pos:restaurant:mergeTables', sourceTableId, targetTableId),
    settleTable: (tableId: string, paymentMethod?: string, userId?: string) => ipcRenderer.invoke('pos:restaurant:settleTable', tableId, paymentMethod, userId),
    getKOTQueue: (storeId?: string) => ipcRenderer.invoke('pos:restaurant:getKOTQueue', storeId),
    getKOTHistory: (storeId?: string) => ipcRenderer.invoke('pos:restaurant:getKOTHistory', storeId),
    updateKOTStatus: (orderId: string, status: string) => ipcRenderer.invoke('pos:restaurant:updateKOTStatus', orderId, status)
  },
  purchasing: {
    getVendors: (storeId?: string) => ipcRenderer.invoke('pos:purchasing:getVendors', storeId),
    createVendor: (dto: any) => ipcRenderer.invoke('pos:purchasing:createVendor', dto),
    deleteVendor: (vendorId: string) => ipcRenderer.invoke('pos:purchasing:deleteVendor', vendorId),
    getPurchaseOrders: (storeId?: string) => ipcRenderer.invoke('pos:purchasing:getPurchaseOrders', storeId),
    createPurchaseOrder: (dto: any) => ipcRenderer.invoke('pos:purchasing:createPurchaseOrder', dto),
    receivePurchaseOrder: (poId: string, userId?: string) => ipcRenderer.invoke('pos:purchasing:receivePurchaseOrder', poId, userId)
  },
  parkedSales: {
    list: (storeId?: string) => ipcRenderer.invoke('pos:parked:list', storeId),
    save: (dto: any) => ipcRenderer.invoke('pos:parked:save', dto),
    delete: (id: string) => ipcRenderer.invoke('pos:parked:delete', id)
  },
  system: {
    clearAllData: () => ipcRenderer.invoke('pos:system:clearAllData'),
    getAppInfo: () => ipcRenderer.invoke('pos:system:getAppInfo'),
    getStartupSettings: () => ipcRenderer.invoke('pos:system:getStartupSettings'),
    setStartupSettings: (dto: { openAtLogin: boolean }) => ipcRenderer.invoke('pos:system:setStartupSettings', dto),
    listBackups: () => ipcRenderer.invoke('pos:system:listBackups'),
    createBackup: (reason?: string) => ipcRenderer.invoke('pos:system:createBackup', reason),
    restoreBackup: (backupIdOrPath: string) => ipcRenderer.invoke('pos:system:restoreBackup', backupIdOrPath),
    exportBackupDialog: (password?: string) => ipcRenderer.invoke('pos:system:exportBackupDialog', password),
    selectBackupArchiveForImport: () => ipcRenderer.invoke('pos:system:selectBackupArchiveForImport'),
    importBackupArchive: (filePath: string, password: string) => ipcRenderer.invoke('pos:system:importBackupArchive', filePath, password)
  },
  diagnostics: {
    submitIssue: (dto: any) => ipcRenderer.invoke('pos:diagnostics:submitIssue', dto),
    listIssues: () => ipcRenderer.invoke('pos:diagnostics:listIssues'),
    previewDbSnapshot: (opts?: any) => ipcRenderer.invoke('pos:diagnostics:previewDbSnapshot', opts),
    flushNow: () => ipcRenderer.invoke('pos:diagnostics:flushNow'),
    captureRuntimeError: (payload: any) => ipcRenderer.invoke('pos:diagnostics:captureRuntimeError', payload)
  },
  trade: {
    getConfig: (storeId?: string) => ipcRenderer.invoke('pos:trade:getConfig', storeId),
    saveConfig: (storeId: string | undefined, patch: any) => ipcRenderer.invoke('pos:trade:saveConfig', storeId, patch),
    stockIn: (dto: any) => ipcRenderer.invoke('pos:trade:stockIn', dto),
    stockOut: (dto: any) => ipcRenderer.invoke('pos:trade:stockOut', dto),
    listSerials: (filters?: any) => ipcRenderer.invoke('pos:trade:listSerials', filters),
    lookupUnit: (query: string, storeId?: string, opts?: any) => ipcRenderer.invoke('pos:trade:lookupUnit', query, storeId, opts),
    updateUnitStatus: (dto: any) => ipcRenderer.invoke('pos:trade:updateUnitStatus', dto),
    refundUnit: (dto: any) => ipcRenderer.invoke('pos:trade:refundUnit', dto),
    refundVerifiedInvoice: (dto: any) => ipcRenderer.invoke('pos:trade:refundVerifiedInvoice', dto),
    verifyDeviceOnSale: (dto: any) => ipcRenderer.invoke('pos:trade:verifyDeviceOnSale', dto),
    createDraftSale: (dto: any) => ipcRenderer.invoke('pos:trade:createDraftSale', dto),
    listDraftSales: (filters?: any) => ipcRenderer.invoke('pos:trade:listDraftSales', filters),
    cancelDraftSale: (draftId: string, storeId?: string) => ipcRenderer.invoke('pos:trade:cancelDraftSale', draftId, storeId),
    finalizeDraftSale: (dto: any) => ipcRenderer.invoke('pos:trade:finalizeDraftSale', dto),
    createRepairTicket: (dto: any) => ipcRenderer.invoke('pos:trade:createRepairTicket', dto),
    listRepairTickets: (filters?: any) => ipcRenderer.invoke('pos:trade:listRepairTickets', filters),
    lookupRepair: (code: string, storeId?: string, opts?: any) => ipcRenderer.invoke('pos:trade:lookupRepair', code, storeId, opts),
    updateRepairTicket: (dto: any) => ipcRenderer.invoke('pos:trade:updateRepairTicket', dto),
    createDocument: (dto: any) => ipcRenderer.invoke('pos:trade:createDocument', dto),
    listDocuments: (filters?: any) => ipcRenderer.invoke('pos:trade:listDocuments', filters),
    createInvoice: (dto: any) => ipcRenderer.invoke('pos:trade:createInvoice', dto),
    convertQuotation: (quotationId: string, opts: any) => ipcRenderer.invoke('pos:trade:convertQuotation', quotationId, opts),
    listContracts: (filters?: any) => ipcRenderer.invoke('pos:trade:listContracts', filters),
    getContract: (idOrInv: string) => ipcRenderer.invoke('pos:trade:getContract', idOrInv),
    collectInstallment: (dto: any) => ipcRenderer.invoke('pos:trade:collectInstallment', dto),
    updateDefaulterMeta: (dto: any) => ipcRenderer.invoke('pos:trade:updateDefaulterMeta', dto),
    getDefaultersQueue: (storeId?: string) => ipcRenderer.invoke('pos:trade:getDefaultersQueue', storeId),
    openWhatsAppReminder: (payload: any) => ipcRenderer.invoke('pos:trade:openWhatsAppReminder', payload),
    getDocumentSignature: (docKind: string, refIdOrInv: string) => ipcRenderer.invoke('pos:trade:getDocumentSignature', docKind, refIdOrInv),
    verifyInvoice: (query: string, storeId?: string) => ipcRenderer.invoke('pos:trade:verifyInvoice', query, storeId),
    printA4Html: (payload: any) => ipcRenderer.invoke('pos:trade:printA4Html', payload)
  },
  sync: {
    getStatus: () => ipcRenderer.invoke('pos:sync:getStatus'),
    getPeers: () => ipcRenderer.invoke('pos:sync:getPeers'),
    triggerNow: () => ipcRenderer.invoke('pos:sync:triggerNow'),
    onReplicated: (callback: (data: any) => void) => {
      const handler = (_event: any, data: any) => callback(data);
      ipcRenderer.on('pos:sync:replicated', handler);
      return () => ipcRenderer.removeListener('pos:sync:replicated', handler);
    }
  }
});

contextBridge.exposeInMainWorld('billmateWindow', {
  minimize: () => ipcRenderer.invoke('pos:window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('pos:window:toggleMaximize'),
  isMaximized: () => ipcRenderer.invoke('pos:window:isMaximized'),
  close: () => ipcRenderer.invoke('pos:window:close'),
  onMaximizeChanged: (callback: (maximized: boolean) => void) => {
    const handler = (_event: any, val: boolean) => callback(Boolean(val));
    ipcRenderer.on('pos:window:maximized', handler);
    return () => ipcRenderer.removeListener('pos:window:maximized', handler);
  }
});

contextBridge.exposeInMainWorld('billmateUpdates', {
  getStatus: () => ipcRenderer.invoke('pos:updates:getStatus'),
  getSettings: () => ipcRenderer.invoke('pos:updates:getSettings'),
  saveSettings: (partial: any) => ipcRenderer.invoke('pos:updates:saveSettings', partial),
  checkForUpdates: (manual: boolean = true) => ipcRenderer.invoke('pos:updates:check', manual),
  downloadUpdate: () => ipcRenderer.invoke('pos:updates:download'),
  cancelDownload: () => ipcRenderer.invoke('pos:updates:cancelDownload'),
  installUpdate: (silent?: boolean) => ipcRenderer.invoke('pos:updates:install', silent),
  postponeUpdate: (hours: number = 24) => ipcRenderer.invoke('pos:updates:postpone', hours),
  skipVersion: (version: string | null) => ipcRenderer.invoke('pos:updates:skipVersion', version),
  getReleaseHistory: () => ipcRenderer.invoke('pos:updates:getHistory'),
  onStatusChanged: (callback: (status: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('pos:updates:status', handler);
    return () => ipcRenderer.removeListener('pos:updates:status', handler);
  },
  onProgress: (callback: (progress: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on('pos:updates:progress', handler);
    return () => ipcRenderer.removeListener('pos:updates:progress', handler);
  },
  onOpenModalRequested: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('pos:updates:openModal', handler);
    return () => ipcRenderer.removeListener('pos:updates:openModal', handler);
  }
});
