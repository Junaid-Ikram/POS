import React, { useState } from 'react';
import {
  Package,
  Layers,
  Users,
  Receipt,
  BarChart3,
  UserCheck,
  Cpu,
  Settings,
  X,
  Store,
  Pill,
  Utensils,
  Truck,
  Laptop
} from 'lucide-react';
import { ProductManagementTab } from './ProductManagementTab.tsx';
import { InventoryManagementTab } from './InventoryManagementTab.tsx';
import { PharmacyManagementTab } from './PharmacyManagementTab.tsx';
import { BoutiqueManagementTab } from './BoutiqueManagementTab.tsx';
import { RestaurantManagementTab } from './RestaurantManagementTab.tsx';
import { PurchasingManagementTab } from './PurchasingManagementTab.tsx';
import { CustomerManagementTab } from './CustomerManagementTab.tsx';
import { SalesHistoryTab } from './SalesHistoryTab.tsx';
import { ReportsAnalyticsTab } from './ReportsAnalyticsTab.tsx';
import { StaffManagementTab } from './StaffManagementTab.tsx';
import { StoreSettingsTab } from './StoreSettingsTab.tsx';
import { HardwareSettingsTab } from './HardwareSettingsTab.tsx';
import { TradeElectronicsHubTab } from '../trade/TradeElectronicsHubTab.tsx';
import { EntitlementService } from '../../services/entitlement.ts';

interface StoreManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'TRADE_HUB' | 'PRODUCTS' | 'BOUTIQUE' | 'RESTAURANT' | 'INVENTORY' | 'PURCHASING' | 'PHARMACY' | 'CUSTOMERS' | 'SALES' | 'REPORTS' | 'STAFF' | 'SETTINGS' | 'HARDWARE';
  onReprintReceipt?: (sale: any) => void;
  currentUser?: any;
  licensePayload?: any;
}

export const StoreManagementModal: React.FC<StoreManagementModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'PRODUCTS',
  onReprintReceipt,
  currentUser,
  licensePayload
}) => {
  const [activeTab, setActiveTab] = useState(initialTab);

  if (!isOpen) return null;

  const activeStoreId = currentUser?.storeId;

  const candidateTabs = [
    { id: 'TRADE_HUB', label: 'Invoicing, Stock & EMI', icon: <Laptop size={15} /> },
    { id: 'PRODUCTS', label: 'Products', icon: <Package size={15} /> },
    { id: 'BOUTIQUE', label: 'Boutique & Matrix', icon: <Layers size={15} /> },
    { id: 'PHARMACY', label: 'Pharmacy & Formulary', icon: <Pill size={15} /> },
    { id: 'RESTAURANT', label: 'Restaurant Floor', icon: <Utensils size={15} /> },
    { id: 'INVENTORY', label: 'Inventory', icon: <Layers size={15} /> },
    { id: 'PURCHASING', label: 'Purchasing & POs', icon: <Truck size={15} /> },
    { id: 'CUSTOMERS', label: 'Customers & Khata', icon: <Users size={15} /> },
    { id: 'SALES', label: 'Sales & Receipts', icon: <Receipt size={15} /> },
    { id: 'REPORTS', label: 'Reports', icon: <BarChart3 size={15} /> },
    { id: 'STAFF', label: 'Staff', icon: <UserCheck size={15} /> },
    { id: 'HARDWARE', label: 'Hardware', icon: <Cpu size={15} /> },
    { id: 'SETTINGS', label: 'Settings', icon: <Settings size={15} /> }
  ];

  const tabs = candidateTabs.filter((t) =>
    EntitlementService.canUserAccessAdminTab(licensePayload, currentUser, t.id)
  );

  const effectiveActiveTab = tabs.some((t) => t.id === activeTab)
    ? activeTab
    : (tabs[0]?.id as any) || 'SALES';

  return (
    <div className="modal-overlay" style={{ padding: '20px' }}>
      <div className="modal-content" style={{
        maxWidth: '1240px',
        width: '95vw',
        height: '90vh',
        display: 'flex',
        flexDirection: 'column',
        padding: '0',
        overflow: 'hidden'
      }}>
        <div className="modal-header" style={{
          padding: '14px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Store size={20} color="var(--accent-cyan)" />
            <div>
              <h2 style={{ fontSize: '15px', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>
                Store Management Hub
              </h2>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Back-Office Operations & Catalog Control
              </span>
            </div>
          </div>

          <button
            onClick={onClose}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{
          display: 'flex',
          gap: '6px',
          backgroundColor: 'var(--bg-surface-elevated)',
          padding: '8px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          overflowX: 'auto',
          flexShrink: 0
        }}>
          {tabs.map((t) => {
            const isActive = effectiveActiveTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={isActive ? 'btn-primary' : 'btn-secondary'}
                style={{ padding: '7px 14px', fontSize: '12px', whiteSpace: 'nowrap' }}
                onClick={() => setActiveTab(t.id as any)}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div style={{ flex: 1, padding: '20px', overflowY: 'auto', backgroundColor: 'var(--bg-canvas)' }}>
          {effectiveActiveTab === 'TRADE_HUB' && <TradeElectronicsHubTab user={currentUser} storeId={activeStoreId} licensePayload={licensePayload} />}
          {effectiveActiveTab === 'PRODUCTS' && <ProductManagementTab user={currentUser} storeId={activeStoreId} licensePayload={licensePayload} />}
          {effectiveActiveTab === 'BOUTIQUE' && <BoutiqueManagementTab storeId={activeStoreId} />}
          {effectiveActiveTab === 'PHARMACY' && <PharmacyManagementTab user={currentUser} storeId={activeStoreId} />}
          {effectiveActiveTab === 'RESTAURANT' && <RestaurantManagementTab />}
          {effectiveActiveTab === 'INVENTORY' && <InventoryManagementTab user={currentUser} storeId={activeStoreId} licensePayload={licensePayload} />}
          {effectiveActiveTab === 'PURCHASING' && <PurchasingManagementTab user={currentUser} storeId={activeStoreId} />}
          {effectiveActiveTab === 'CUSTOMERS' && <CustomerManagementTab user={currentUser} storeId={activeStoreId} licensePayload={licensePayload} />}
          {effectiveActiveTab === 'SALES' && <SalesHistoryTab user={currentUser} storeId={activeStoreId} licensePayload={licensePayload} onReprintReceipt={onReprintReceipt} />}
          {effectiveActiveTab === 'REPORTS' && <ReportsAnalyticsTab storeId={activeStoreId} />}
          {effectiveActiveTab === 'STAFF' && <StaffManagementTab currentUser={currentUser} licensePayload={licensePayload} />}
          {effectiveActiveTab === 'HARDWARE' && <HardwareSettingsTab />}
          {effectiveActiveTab === 'SETTINGS' && <StoreSettingsTab storeId={activeStoreId} licensePayload={licensePayload} />}
        </div>
      </div>
    </div>
  );
};
