import React, { useState, useEffect } from 'react';
import {
  LayoutGrid,
  ShoppingBag,
  Package,
  Users,
  BarChart3,
  Settings,
  Plus,
  Search,
  Bell,
  HelpCircle,
  Grid,
  TrendingUp,
  TrendingDown,
  Laptop,
  Smartphone,
  Headphones,
  Keyboard,
  ChevronLeft,
  ChevronRight,
  LogOut,
  RefreshCw,
  Eye,
  CreditCard,
  Layers,
  ArrowUpRight,
  Utensils,
  Truck,
  UserCheck,
  Cpu,
  Pill,
  AlertTriangle,
  X,
  FileText,
  PackagePlus,
  PackageMinus,
  ScanBarcode,
  Wrench,
  CalendarClock,
  AlertOctagon,
  MessageSquare,
  Palette,
  ShieldCheck,
  Sliders
} from 'lucide-react';
import { BillmateLogo } from './BillmateLogo.tsx';
import { AreaChart } from './charts/AreaChart.tsx';
import { ProductManagementTab } from './store-management/ProductManagementTab.tsx';
import { InventoryManagementTab } from './store-management/InventoryManagementTab.tsx';
import { CustomerManagementTab } from './store-management/CustomerManagementTab.tsx';
import { SalesHistoryTab } from './store-management/SalesHistoryTab.tsx';
import { ReportsAnalyticsTab } from './store-management/ReportsAnalyticsTab.tsx';
import { StaffManagementTab } from './store-management/StaffManagementTab.tsx';
import { HardwareSettingsTab } from './store-management/HardwareSettingsTab.tsx';
import { StoreSettingsTab } from './store-management/StoreSettingsTab.tsx';
import { RestaurantManagementTab } from './store-management/RestaurantManagementTab.tsx';
import { PurchasingManagementTab } from './store-management/PurchasingManagementTab.tsx';
import { PharmacyManagementTab } from './store-management/PharmacyManagementTab.tsx';
import { BoutiqueManagementTab } from './store-management/BoutiqueManagementTab.tsx';
import { TradeElectronicsHubTab } from './trade/TradeElectronicsHubTab.tsx';
import { TradeUnitsTrackerView } from './trade/TradeUnitsTrackerView.tsx';
import { TradeRepairsView } from './trade/TradeRepairsView.tsx';
import { ThemeSwitcher } from './ThemeSwitcher.tsx';
import { LeaseStatusHeaderBadge } from './LeaseStatusHeaderBadge.tsx';
import { SupportAndDiagnosticsPanel } from './SupportAndDiagnosticsPanel.tsx';
import { ExpiryNotificationsBell } from './ExpiryNotificationsBell.tsx';
import { POSBridge } from '../api/pos-bridge.ts';
import { Money } from '../../../../../packages/domain/src/money.ts';
import { EntitlementService } from '../services/entitlement.ts';

interface AdminHubScreenProps {
  user: any;
  licensePayload?: any;
  onOpenCashierRegister: () => void;
  onLogout: () => void;
  onReprintReceipt?: (sale: any) => void;
}

export const AdminHubScreen: React.FC<AdminHubScreenProps> = ({
  user,
  licensePayload,
  onOpenCashierRegister,
  onLogout,
  onReprintReceipt
}) => {
  const isTradeLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'trade_electronics');
  const canViewCostPrice = EntitlementService.canViewCostPrice(user);
  const roleUp = String(user?.role || '').toUpperCase();
  const defaultHubTab = (() => {
    if (isTradeLicensed) {
      if (roleUp === 'STOREKEEPER' && EntitlementService.canUserAccessAdminTab(licensePayload, user, 'TRADE_STOCK_IN')) {
        return 'TRADE_STOCK_IN';
      }
      if (roleUp === 'RECOVERY_OFFICER' && EntitlementService.canUserAccessAdminTab(licensePayload, user, 'TRADE_DEFAULTERS')) {
        return 'TRADE_DEFAULTERS';
      }
      if (EntitlementService.canUserAccessAdminTab(licensePayload, user, 'TRADE_INVOICING')) {
        return 'TRADE_INVOICING';
      }
    }
    return EntitlementService.canUserAccessAdminTab(licensePayload, user, 'OVERVIEW')
      ? 'OVERVIEW'
      : EntitlementService.canUserAccessAdminTab(licensePayload, user, 'INVENTORY')
        ? 'INVENTORY'
        : 'PRODUCTS';
  })();

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [activeNavTab, setActiveNavTab] = useState<
    | 'OVERVIEW'
    | 'TRADE_INVOICING'
    | 'TRADE_UNITS'
    | 'TRADE_REPAIRS'
    | 'TRADE_STOCK_IN'
    | 'TRADE_STOCK_OUT'
    | 'TRADE_INSTALLMENTS'
    | 'TRADE_DEFAULTERS'
    | 'TRADE_WHATSAPP'
    | 'TRADE_INVOICE_DESIGNER'
    | 'TRADE_SEAL_VERIFIER'
    | 'TRADE_SETTINGS'
    | 'SALES'
    | 'PRODUCTS'
    | 'BOUTIQUE'
    | 'INVENTORY'
    | 'PHARMACY'
    | 'RESTAURANT'
    | 'PURCHASING'
    | 'CUSTOMERS'
    | 'REPORTS'
    | 'SETTINGS'
    | 'STAFF'
    | 'HARDWARE'
    | 'SUPPORT'
  >(defaultHubTab);

  const [timeframe, setTimeframe] = useState<'1D' | '7D' | '30D'>('7D');
  const [searchQuery, setSearchQuery] = useState('');
  const [recentSales, setRecentSales] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>(user?.storeId || '');
  const [showAddBranchModal, setShowAddBranchModal] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchCity, setNewBranchCity] = useState('Lahore');
  const [branchError, setBranchError] = useState<string | null>(null);

  // Feature Entitlements Gating
  const isPharmacyLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'pharmacy');
  const isRestaurantLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'restaurant');
  const isBoutiqueLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'boutique');
  const isInventoryLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'inventory');
  const isPurchasingLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'purchasing');
  const isReportsLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'reports');
  const isCustomerCreditLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'customer_credit');
  const isMultiBranchLicensed = EntitlementService.isFeatureLicensed(licensePayload, 'multi_branch') || (licensePayload?.max_branches || 1) > 1;

  // Real dashboard metrics loaded from POSBridge
  const [metrics, setMetrics] = useState({
    totalSalesCents: 0,
    totalTransactions: 0,
    avgOrderValueCents: 0,
    netProfitCents: 0
  });

  // Real chart data (defaults to empty)
  const [chartDatasets, setChartDatasets] = useState<Record<string, { label: string; value: number }[]>>({
    '1D': [],
    '7D': [],
    '30D': []
  });

  // Real top products from sales data
  const [topProducts, setTopProducts] = useState<{ name: string; sku: string; units: number; icon: React.ReactNode }[]>([]);

  // Load real dashboard data
  const loadDashboardData = async () => {
    const activeStoreId = selectedStoreId || user?.storeId;
    try {
      const brs = await POSBridge.branches.list();
      setBranches(brs || []);
      if (!selectedStoreId && brs?.length > 0) {
        setSelectedStoreId(brs[0].id);
      }
    } catch { /* ignore */ }

    try {
      const summary = await POSBridge.reports.getDailySummary(activeStoreId);
      const realProfitCents = (summary.totalInvoices || 0) > 0
        ? (summary.netProfitCents ?? Math.max(0, (summary.totalNetSalesCents || 0) - (summary.totalCostCents || 0)))
        : 0;
      setMetrics({
        totalSalesCents: summary.totalNetSalesCents || 0,
        totalTransactions: summary.totalInvoices || 0,
        avgOrderValueCents: summary.averageOrderValueCents || 0,
        netProfitCents: realProfitCents
      });
    } catch { /* fallback */ }

    try {
      const [vel1D, vel7D, vel30D] = await Promise.all([
        (POSBridge.reports as any).getHourlyVelocity(activeStoreId, 'TODAY'),
        (POSBridge.reports as any).getHourlyVelocity(activeStoreId, '7D'),
        (POSBridge.reports as any).getHourlyVelocity(activeStoreId, '30D')
      ]);
      setChartDatasets({
        '1D': vel1D || [],
        '7D': vel7D || [],
        '30D': vel30D || []
      });
    } catch { /* fallback */ }

    try {
      const perf = await POSBridge.reports.getProductPerformance(activeStoreId, 4);
      const colors = ['#6366f1', '#06b6d4', '#10b981', '#f59e0b'];
      setTopProducts(perf.map((p: any, i: number) => ({
        name: p.name,
        sku: p.sku,
        units: p.quantitySold,
        icon: <Package size={16} color={colors[i % colors.length]} />
      })));
    } catch { /* fallback */ }
  };

  const loadRecentSales = async () => {
    try {
      const sales = await POSBridge.sales.search({ storeId: selectedStoreId || user?.storeId, limit: 5 });
      setRecentSales(sales || []);
    } catch {
      // Fallback
    }
  };

  // Live In-Store LAN Mesh Synchronization Status
  const [syncStatus, setSyncStatus] = useState<any>({
    pendingOutboxCount: 0,
    activePeersCount: 0,
    isMeshConnected: false
  });

  useEffect(() => {
    const refreshAll = () => {
      loadRecentSales();
      loadDashboardData();
    };
    refreshAll();
    const fetchSync = () => {
      POSBridge.sync.getStatus().then((st) => setSyncStatus(st)).catch(() => {});
    };
    fetchSync();
    const interval = setInterval(fetchSync, 3000);
    window.addEventListener('billmate:sync-replicated', refreshAll);
    return () => {
      clearInterval(interval);
      window.removeEventListener('billmate:sync-replicated', refreshAll);
    };
  }, [user?.storeId, selectedStoreId]);

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim()) return;
    setBranchError(null);
    const res = await POSBridge.branches.create({ name: newBranchName.trim(), city: newBranchCity.trim() || 'Lahore' });
    if (res?.success && res.branch) {
      setShowAddBranchModal(false);
      setNewBranchName('');
      const brs = await POSBridge.branches.list();
      setBranches(brs || []);
      setSelectedStoreId(res.branch.id);
    } else {
      setBranchError(res?.error || 'Failed to create outlet.');
    }
  };

  // Sync activeNavTab dynamically if the license's business type is reassigned live by the Licensing Authority
  // or if the current user role cannot access the previously selected tab
  const prevIsTradeRef = React.useRef<boolean>(isTradeLicensed);
  useEffect(() => {
    const flippedToTrade = !prevIsTradeRef.current && isTradeLicensed;
    prevIsTradeRef.current = isTradeLicensed;
    if (
      (flippedToTrade && activeNavTab === 'OVERVIEW') ||
      (activeNavTab !== 'SUPPORT' && !EntitlementService.canUserAccessAdminTab(licensePayload, user, activeNavTab))
    ) {
      setActiveNavTab(defaultHubTab);
    }
  }, [isTradeLicensed, licensePayload, user, activeNavTab, defaultHubTab]);

  // Build grouped, easy-to-scan navigation items strictly gated by BOTH License Entitlements AND User Role/Permissions
  // Trade / Computer / Solar / Electronics / Sanitary shops NEVER use the thermal grocery register
  const canOpenRegister = !isTradeLicensed && EntitlementService.hasPermission(user, 'pos:checkout');
  const canOpenTradeInvoicing =
    isTradeLicensed && EntitlementService.canUserAccessAdminTab(licensePayload, user, 'TRADE_INVOICING');
  const candidateNavItems: Array<{ id: string; label: string; group: string; icon: React.ReactNode }> = isTradeLicensed
    ? [
        // 1. Counter & Billing
        { id: 'OVERVIEW', group: 'Counter & Billing', label: 'Dashboard', icon: <LayoutGrid size={16} /> },
        {
          id: 'TRADE_INVOICING',
          group: 'Counter & Billing',
          label: roleUp === 'SALES_EXEC' ? 'Salesman Counter' : roleUp === 'CASHIER' ? 'Cashier Counter' : 'Counter & Billing',
          icon: <FileText size={16} />
        },
        { id: 'SALES', group: 'Counter & Billing', label: 'Sales History', icon: <ShoppingBag size={16} /> },
        { id: 'TRADE_SEAL_VERIFIER', group: 'Counter & Billing', label: 'Verify Invoice Seal', icon: <ShieldCheck size={16} /> },

        // 2. Catalog, Stock & Repairs
        { id: 'PRODUCTS', group: 'Catalog & Stock', label: 'Products & Specs', icon: <Package size={16} /> },
        { id: 'TRADE_UNITS', group: 'Catalog & Stock', label: 'Display & Barcodes', icon: <ScanBarcode size={16} /> },
        { id: 'TRADE_STOCK_IN', group: 'Catalog & Stock', label: 'Stock In (GRN)', icon: <PackagePlus size={16} /> },
        { id: 'TRADE_STOCK_OUT', group: 'Catalog & Stock', label: 'Stock Out & Challans', icon: <PackageMinus size={16} /> },
        { id: 'TRADE_REPAIRS', group: 'Catalog & Stock', label: 'Customer Repairs', icon: <Wrench size={16} /> },
        { id: 'PURCHASING', group: 'Catalog & Stock', label: 'Vendors & POs', icon: <Truck size={16} /> },

        // 3. Installments & Khata
        { id: 'TRADE_INSTALLMENTS', group: 'Installments & Khata', label: 'EMI Installments', icon: <CalendarClock size={16} /> },
        { id: 'TRADE_DEFAULTERS', group: 'Installments & Khata', label: 'Defaulters', icon: <AlertOctagon size={16} /> },
        { id: 'TRADE_WHATSAPP', group: 'Installments & Khata', label: 'WhatsApp Reminders', icon: <MessageSquare size={16} /> },
        { id: 'CUSTOMERS', group: 'Installments & Khata', label: 'Customers & Khata', icon: <Users size={16} /> },

        // 4. Design & Administration
        { id: 'TRADE_INVOICE_DESIGNER', group: 'Design & Admin', label: 'Invoice Designer', icon: <Palette size={16} /> },
        { id: 'REPORTS', group: 'Design & Admin', label: 'Reports & P&L', icon: <BarChart3 size={16} /> },
        { id: 'STAFF', group: 'Design & Admin', label: 'Staff Accounts', icon: <UserCheck size={16} /> },
        { id: 'TRADE_SETTINGS', group: 'Design & Admin', label: 'EMI & Defaulter Rules', icon: <Sliders size={16} /> },
        { id: 'SETTINGS', group: 'Design & Admin', label: 'Store & Backups', icon: <Settings size={16} /> },
        { id: 'SUPPORT', group: 'Design & Admin', label: 'Help & Support', icon: <HelpCircle size={16} /> }
      ]
    : [
        { id: 'OVERVIEW', group: 'Operations', label: 'Overview', icon: <LayoutGrid size={16} /> },
        { id: 'SALES', group: 'Operations', label: 'Sales History', icon: <ShoppingBag size={16} /> },
        { id: 'PRODUCTS', group: 'Catalog & Stock', label: 'Products & Catalog', icon: <Package size={16} /> },
        { id: 'BOUTIQUE', group: 'Catalog & Stock', label: 'Boutique & Matrix', icon: <Layers size={16} /> },
        { id: 'PHARMACY', group: 'Catalog & Stock', label: 'Pharmacy & Formulary', icon: <Pill size={16} /> },
        { id: 'RESTAURANT', group: 'Operations', label: 'Restaurant Floor', icon: <Utensils size={16} /> },
        { id: 'INVENTORY', group: 'Catalog & Stock', label: 'Inventory & Stock', icon: <Layers size={16} /> },
        { id: 'PURCHASING', group: 'Catalog & Stock', label: 'Vendors & POs', icon: <Truck size={16} /> },
        { id: 'CUSTOMERS', group: 'Customers & Reports', label: 'Customers & Khata', icon: <Users size={16} /> },
        { id: 'REPORTS', group: 'Customers & Reports', label: 'Reports & P&L', icon: <BarChart3 size={16} /> },
        { id: 'STAFF', group: 'Administration', label: 'Staff Accounts', icon: <UserCheck size={16} /> },
        { id: 'HARDWARE', group: 'Administration', label: 'Hardware', icon: <Cpu size={16} /> },
        { id: 'SETTINGS', group: 'Administration', label: 'Store Settings', icon: <Settings size={16} /> },
        { id: 'SUPPORT', group: 'Administration', label: 'Help & Support', icon: <HelpCircle size={16} /> }
      ];
  const navItems = candidateNavItems.filter((item) =>
    item.id === 'SUPPORT' || EntitlementService.canUserAccessAdminTab(licensePayload, user, item.id)
  );
  const groupedNavSections: Array<{ group: string; items: typeof navItems }> = [];
  for (const item of navItems) {
    let sec = groupedNavSections.find((g) => g.group === item.group);
    if (!sec) {
      sec = { group: item.group, items: [] };
      groupedNavSections.push(sec);
    }
    sec.items.push(item);
  }

  return (
    <div style={{
      display: 'flex',
      height: '100%',
      width: '100%',
      backgroundColor: 'var(--bg-canvas)',
      color: 'var(--text-primary)',
      fontFamily: 'Inter, system-ui, sans-serif',
      overflow: 'hidden'
    }}>
      {/* 1. Left Collapsible Sidebar */}
      <aside style={{
        width: isSidebarCollapsed ? '68px' : '230px',
        backgroundColor: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        transition: 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
        flexShrink: 0,
        zIndex: 20
      }}>
        {/* Top Header & Brand */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{
            height: '60px',
            padding: '0 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: isSidebarCollapsed ? 'center' : 'space-between',
            borderBottom: '1px solid var(--border-subtle)',
            flexShrink: 0
          }}>
            {!isSidebarCollapsed && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <BillmateLogo size={30} />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.2px' }}>
                    Billmate POS
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                    {roleUp === 'SALES_EXEC' ? 'Salesman Console' : roleUp === 'CASHIER' ? 'Cashier Counter' : 'Admin Console'}
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                padding: '6px',
                borderRadius: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
              title={isSidebarCollapsed ? 'Expand' : 'Collapse'}
            >
              {isSidebarCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
            </button>
          </div>

          {/* Grouped Navigation Links */}
          <nav style={{ padding: '8px 10px 12px', display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto', flex: 1 }}>
            {groupedNavSections.map((section) => (
              <div key={section.group} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {!isSidebarCollapsed && (
                  <div
                    style={{
                      fontSize: '9.5px',
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      letterSpacing: '0.07em',
                      color: 'var(--text-muted)',
                      padding: '4px 10px 3px',
                      userSelect: 'none'
                    }}
                  >
                    {section.group}
                  </div>
                )}
                {section.items.map((nav) => {
                  const isActive = activeNavTab === nav.id;
                  return (
                    <button
                      key={nav.id}
                      type="button"
                      onClick={() => setActiveNavTab(nav.id as any)}
                      title={isSidebarCollapsed ? `${section.group}: ${nav.label}` : undefined}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        width: '100%',
                        padding: isSidebarCollapsed ? '8px 0' : '7px 11px',
                        justifyContent: isSidebarCollapsed ? 'center' : 'flex-start',
                        borderRadius: '7px',
                        border: 'none',
                        backgroundColor: isActive ? 'rgba(99, 102, 241, 0.16)' : 'transparent',
                        color: isActive ? '#818cf8' : 'var(--text-secondary)',
                        fontWeight: isActive ? 700 : 500,
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>{nav.icon}</span>
                      {!isSidebarCollapsed && (
                        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {nav.label}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Section: + New A4 Invoice / Transaction Button (only if permitted) & Profile */}
        <div style={{ padding: '14px 10px', borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {canOpenTradeInvoicing ? (
            <button
              type="button"
              onClick={() => setActiveNavTab('TRADE_INVOICING')}
              style={{
                width: '100%',
                padding: '11px 14px',
                borderRadius: '8px',
                border: 'none',
                background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: '0 4px 14px rgba(99, 102, 241, 0.35)'
              }}
              title={roleUp === 'SALES_EXEC' ? 'Create New Draft Sale' : 'Open Counter & Commercial Invoicing'}
            >
              <Plus size={16} />
              {!isSidebarCollapsed && <span>{roleUp === 'SALES_EXEC' ? 'New Draft Sale' : 'New Invoice / Sale'}</span>}
            </button>
          ) : canOpenRegister ? (
            <button
              type="button"
              onClick={onOpenCashierRegister}
              style={{
                width: '100%',
                padding: '11px 14px',
                borderRadius: '8px',
                border: 'none',
                background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: '0 4px 14px rgba(99, 102, 241, 0.35)'
              }}
              title="Open Cashier Register (F1)"
            >
              <Plus size={16} />
              {!isSidebarCollapsed && <span>+ New Transaction</span>}
            </button>
          ) : null}

          {/* User Profile Info */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '8px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-surface-elevated)',
            border: '1px solid var(--border-subtle)'
          }}>
            <div style={{
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              backgroundColor: '#3b82f6',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '12px',
              flexShrink: 0
            }}>
              {(user?.fullName || 'A')[0]}
            </div>
            {!isSidebarCollapsed && (
              <div style={{ overflow: 'hidden', lineHeight: '1.2', flex: 1 }}>
                <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                  {user?.fullName || 'Store Admin'}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                  {user?.role || 'Admin Profile'}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onLogout}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px' }}
              title="Lock Console (F12)"
            >
              <LogOut size={13} />
            </button>
          </div>
        </div>
      </aside>

      {/* 2. Main Console View Area */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        
        {/* Top Console Bar */}
        <header style={{
          height: '60px',
          padding: '0 24px',
          backgroundColor: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <h1 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
              Admin Console
            </h1>
            {(branches.length > 0 || isMultiBranchLicensed) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <select
                  className="form-select"
                  style={{ height: '32px', fontSize: '12px', padding: '0 10px' }}
                  value={selectedStoreId}
                  onChange={(e) => setSelectedStoreId(e.target.value)}
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.city || b.code})
                    </option>
                  ))}
                </select>
                {isMultiBranchLicensed && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: '32px', padding: '0 10px', fontSize: '11px' }}
                    onClick={() => setShowAddBranchModal(true)}
                  >
                    + Add Outlet
                  </button>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ position: 'relative', width: '260px' }}>
              <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                placeholder="Search..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="form-input"
                style={{ paddingLeft: '32px', height: '34px', fontSize: '12px', backgroundColor: 'var(--input-bg)' }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {/* In-Store Mesh Indicator */}
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: '20px',
                  fontSize: '11px',
                  fontWeight: 600,
                  backgroundColor: syncStatus.activePeersCount > 0
                    ? 'rgba(16, 185, 129, 0.12)'
                    : syncStatus.pendingOutboxCount > 0
                    ? 'rgba(245, 158, 11, 0.12)'
                    : 'rgba(99, 102, 241, 0.08)',
                  color: syncStatus.activePeersCount > 0
                    ? '#10b981'
                    : syncStatus.pendingOutboxCount > 0
                    ? '#f59e0b'
                    : '#818cf8',
                  border: `1px solid ${
                    syncStatus.activePeersCount > 0
                      ? 'rgba(16, 185, 129, 0.3)'
                      : syncStatus.pendingOutboxCount > 0
                      ? 'rgba(245, 158, 11, 0.3)'
                      : 'rgba(99, 102, 241, 0.2)'
                  }`
                }}
                title={`In-Store LAN Mesh: ${syncStatus.activePeersCount} peer till(s) online, ${syncStatus.pendingOutboxCount} outbox records pending.`}
              >
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: syncStatus.activePeersCount > 0
                      ? '#10b981'
                      : syncStatus.pendingOutboxCount > 0
                      ? '#f59e0b'
                      : '#818cf8'
                  }}
                />
                <span>
                  {syncStatus.activePeersCount > 0
                    ? `Mesh (${syncStatus.activePeersCount} Peer${syncStatus.activePeersCount === 1 ? '' : 's'})`
                    : syncStatus.pendingOutboxCount > 0
                    ? `Outbox (${syncStatus.pendingOutboxCount})`
                    : 'Mesh Ready'}
                </span>
              </div>

              <LeaseStatusHeaderBadge />
              <ThemeSwitcher compact={true} />
              <ExpiryNotificationsBell
                storeId={selectedStoreId || user?.storeId}
                onNavigateToInventory={() =>
                  setActiveNavTab(isPharmacyLicensed ? 'PHARMACY' : 'INVENTORY')
                }
              />
              <button type="button" className="btn-secondary" style={{ padding: '6px 8px' }} title="Report Issue & Technical Support" onClick={() => setActiveNavTab('SUPPORT')}>
                <HelpCircle size={15} color="var(--text-secondary)" />
              </button>
            </div>
          </div>
        </header>

        {/* 3. Sub-views Switcher */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', backgroundColor: 'var(--bg-canvas)' }}>
          
          {/* A. OVERVIEW DASHBOARD */}
          {activeNavTab === 'OVERVIEW' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '1400px', margin: '0 auto' }}>
              
              {/* 4 Top KPI Metric Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px' }}>
                
                {/* 1. Total Sales */}
                <div style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '16px 18px',
                  boxShadow: 'var(--shadow-card)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Total Sales
                    </span>
                    <TrendingUp size={15} color="#06b6d4" />
                  </div>
                  <div className="mono" style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
                    Rs. {(metrics.totalSalesCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>

                {/* 2. Total Transactions */}
                <div style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '16px 18px',
                  boxShadow: 'var(--shadow-card)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Total Transactions
                    </span>
                    <TrendingUp size={15} color="#06b6d4" />
                  </div>
                  <div className="mono" style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
                    {metrics.totalTransactions.toLocaleString()}
                  </div>
                </div>

                {/* 3. Avg Order Value */}
                <div style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '10px',
                  padding: '16px 18px',
                  boxShadow: 'var(--shadow-card)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Avg Order Value
                    </span>
                    <TrendingUp size={15} color="#f59e0b" />
                  </div>
                  <div className="mono" style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
                    Rs. {(metrics.avgOrderValueCents / 100).toFixed(2)}
                  </div>
                </div>

                {/* 4. Net Profit (Hidden from roles without cost-price access) */}
                {canViewCostPrice && (
                  <div style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '10px',
                    padding: '16px 18px',
                    boxShadow: 'var(--shadow-card)'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Net Profit
                      </span>
                      <TrendingUp size={15} color="#10b981" />
                    </div>
                    <div className="mono" style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
                      Rs. {(metrics.netProfitCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                )}

              </div>

              {/* Middle Section: Sales Performance Area Chart + Top Products */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '16px' }}>
                
                {/* Sales Performance Area Chart Card */}
                <div style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '12px',
                  padding: '20px 22px',
                  boxShadow: 'var(--shadow-card)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
                    <div>
                      <h3 style={{ fontSize: '14.5px', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
                        Sales Performance
                      </h3>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span>
                          Window Total:{' '}
                          <strong className="mono" style={{ color: 'var(--price-text)' }}>
                            Rs. {(chartDatasets[timeframe] || []).reduce((acc, d) => acc + (d.value || 0), 0).toLocaleString()}
                          </strong>
                        </span>
                        <span>•</span>
                        <span>
                          Peak:{' '}
                          <strong className="mono" style={{ color: 'var(--text-secondary)' }}>
                            Rs. {Math.max(0, ...(chartDatasets[timeframe] || []).map((d) => d.value || 0)).toLocaleString()}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', backgroundColor: 'var(--bg-inset)', borderRadius: '8px', padding: '3px', border: '1px solid var(--border-subtle)' }}>
                      {(['1D', '7D', '30D'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTimeframe(t)}
                          style={{
                            padding: '5px 12px',
                            fontSize: '11px',
                            fontWeight: 700,
                            border: 'none',
                            borderRadius: '6px',
                            backgroundColor: timeframe === t ? 'var(--accent-indigo)' : 'transparent',
                            color: timeframe === t ? '#ffffff' : 'var(--text-secondary)',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ width: '100%', height: '230px' }}>
                    <AreaChart
                      data={chartDatasets[timeframe]}
                      height={230}
                      strokeColor="var(--accent-indigo)"
                    />
                  </div>
                </div>

                {/* Top Products List Card */}
                <div style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '12px',
                  padding: '20px 22px',
                  boxShadow: 'var(--shadow-card)'
                }}>
                  <h3 style={{ fontSize: '14.5px', fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 16px 0' }}>
                    Top Products
                  </h3>

                  {topProducts.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '34px 16px', color: 'var(--text-muted)', fontSize: '12px' }}>
                      <Package size={26} style={{ marginBottom: '8px', opacity: 0.4 }} />
                      <div style={{ fontWeight: 700, marginBottom: '4px', color: 'var(--text-secondary)' }}>No Sales Data Yet</div>
                      <div>Start selling to see your top-performing products here.</div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                      {(() => {
                        const maxUnits = Math.max(1, ...topProducts.map((item) => Number(item.units || 0)));
                        return topProducts.map((p, idx) => {
                          const pct = Math.min(100, Math.max(8, Math.round(((Number(p.units) || 0) / maxUnits) * 100)));
                          return (
                            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                  <div style={{
                                    width: '34px',
                                    height: '34px',
                                    borderRadius: '8px',
                                    backgroundColor: 'var(--bg-surface-elevated)',
                                    border: '1px solid var(--border-subtle)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0
                                  }}>
                                    {p.icon}
                                  </div>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</div>
                                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }} className="mono">SKU: {p.sku}</div>
                                  </div>
                                </div>

                                <span className="mono" style={{ fontSize: '12px', fontWeight: 800, color: 'var(--accent-text)', whiteSpace: 'nowrap' }}>
                                  {p.units} Units
                                </span>
                              </div>
                              <div style={{ width: '100%', height: '5px', borderRadius: '999px', backgroundColor: 'var(--bg-inset)', overflow: 'hidden' }}>
                                <div style={{
                                  width: `${pct}%`,
                                  height: '100%',
                                  borderRadius: '999px',
                                  background: 'linear-gradient(90deg, var(--accent-indigo), var(--accent-cyan))',
                                  transition: 'width 0.3s ease'
                                }} />
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>

              </div>

              {/* Bottom Section: Recent Transactions */}
              <div style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '12px',
                padding: '20px 22px',
                boxShadow: 'var(--shadow-card)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                  <h3 style={{ fontSize: '14.5px', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
                    Recent Transactions
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveNavTab('SALES')}
                    style={{ background: 'none', border: 'none', color: 'var(--accent-indigo)', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    View All <ArrowUpRight size={13} />
                  </button>
                </div>

                <div className="table-container" style={{ boxShadow: 'none' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>TXN ID</th>
                        <th>Customer</th>
                        <th style={{ textAlign: 'right' }}>Amount</th>
                        <th style={{ textAlign: 'center' }}>Status</th>
                        <th style={{ textAlign: 'right' }}>Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentSales.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                            No recent transactions recorded yet.
                          </td>
                        </tr>
                      ) : (
                        recentSales.map((s) => {
                          const statusClass = s.status === 'COMPLETED' ? 'badge-completed' : s.status === 'PENDING' ? 'badge-pending' : 'badge-refunded';
                          return (
                            <tr key={s.id}>
                              <td className="mono">
                                <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{s.invoiceNumber || s.id}</span>
                              </td>
                              <td style={{ color: 'var(--text-secondary)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                  <span>{s.customerName || 'Walk-in Customer'}</span>
                                  {s.tableNumber ? (
                                    <span style={{ fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '8px', backgroundColor: 'rgba(16, 185, 129, 0.14)', color: 'var(--accent-emerald)' }}>
                                      DINE-IN • {s.tableNumber}
                                    </span>
                                  ) : s.orderMode === 'TAKEAWAY' ? (
                                    <span style={{ fontSize: '10px', fontWeight: 800, padding: '1px 6px', borderRadius: '8px', backgroundColor: 'rgba(99, 102, 241, 0.14)', color: 'var(--accent-indigo)' }}>
                                      TAKEAWAY
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--price-text)' }} className="mono">
                                Rs. {(s.totalCents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                <span className={`badge ${statusClass}`}>
                                  {s.status}
                                </span>
                              </td>
                              <td style={{ textAlign: 'right', color: 'var(--text-muted)', fontSize: '11.5px' }} className="mono">
                                {new Date(s.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </div>
          )}

          {/* B. Sub-Modules — Dedicated Split Trade & Electronics Pages */}
          {(activeNavTab === 'TRADE_INVOICING' ||
            activeNavTab === 'TRADE_STOCK_IN' ||
            activeNavTab === 'TRADE_STOCK_OUT' ||
            activeNavTab === 'TRADE_INSTALLMENTS' ||
            activeNavTab === 'TRADE_DEFAULTERS' ||
            activeNavTab === 'TRADE_WHATSAPP' ||
            activeNavTab === 'TRADE_INVOICE_DESIGNER' ||
            activeNavTab === 'TRADE_SEAL_VERIFIER' ||
            activeNavTab === 'TRADE_SETTINGS') && (
            <TradeElectronicsHubTab
              user={user}
              storeId={selectedStoreId || user?.storeId}
              licensePayload={licensePayload}
              activeSection={
                activeNavTab === 'TRADE_INVOICING' ? 'INVOICING' :
                activeNavTab === 'TRADE_STOCK_IN' ? 'STOCK_IN' :
                activeNavTab === 'TRADE_STOCK_OUT' ? 'STOCK_OUT' :
                activeNavTab === 'TRADE_INSTALLMENTS' ? 'INSTALLMENTS' :
                activeNavTab === 'TRADE_DEFAULTERS' ? 'DEFAULTERS' :
                activeNavTab === 'TRADE_WHATSAPP' ? 'WHATSAPP' :
                activeNavTab === 'TRADE_INVOICE_DESIGNER' ? 'INVOICE_DESIGNER' :
                activeNavTab === 'TRADE_SEAL_VERIFIER' ? 'SEAL_VERIFIER' :
                'SETTINGS'
              }
            />
          )}
          {activeNavTab === 'TRADE_UNITS' && (
            <TradeUnitsTrackerView
              user={user}
              storeId={selectedStoreId || user?.storeId}
              licensePayload={licensePayload}
            />
          )}
          {activeNavTab === 'TRADE_REPAIRS' && (
            <TradeRepairsView
              user={user}
              storeId={selectedStoreId || user?.storeId}
              licensePayload={licensePayload}
            />
          )}
          {activeNavTab === 'SALES' && <SalesHistoryTab user={user} storeId={selectedStoreId || user?.storeId} licensePayload={licensePayload} onReprintReceipt={onReprintReceipt} />}
          {activeNavTab === 'PRODUCTS' && (
            <ProductManagementTab
              user={user}
              storeId={selectedStoreId || user?.storeId}
              licensePayload={licensePayload}
              onNavigateToPharmacy={() => setActiveNavTab('PHARMACY')}
            />
          )}
          {activeNavTab === 'BOUTIQUE' && <BoutiqueManagementTab storeId={selectedStoreId || user?.storeId} />}
          {activeNavTab === 'PHARMACY' && <PharmacyManagementTab user={user} storeId={selectedStoreId || user?.storeId} />}
          {activeNavTab === 'RESTAURANT' && <RestaurantManagementTab />}
          {activeNavTab === 'INVENTORY' && <InventoryManagementTab user={user} storeId={selectedStoreId || user?.storeId} branches={branches} licensePayload={licensePayload} />}
          {activeNavTab === 'PURCHASING' && <PurchasingManagementTab user={user} storeId={selectedStoreId || user?.storeId} />}
          {activeNavTab === 'CUSTOMERS' && <CustomerManagementTab user={user} storeId={selectedStoreId || user?.storeId} licensePayload={licensePayload} />}
          {activeNavTab === 'REPORTS' && <ReportsAnalyticsTab storeId={selectedStoreId || user?.storeId} />}
          {activeNavTab === 'SETTINGS' && <StoreSettingsTab storeId={selectedStoreId || user?.storeId} licensePayload={licensePayload} />}
          {activeNavTab === 'STAFF' && <StaffManagementTab currentUser={{ ...user, storeId: selectedStoreId || user?.storeId }} licensePayload={licensePayload} />}
          {activeNavTab === 'HARDWARE' && <HardwareSettingsTab />}
          {activeNavTab === 'SUPPORT' && <SupportAndDiagnosticsPanel licensePayload={licensePayload} />}

        </div>

        {showAddBranchModal && (
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '420px' }}>
              <div className="modal-header">
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>Add New Branch / Outlet</h3>
                <button type="button" onClick={() => setShowAddBranchModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center' }}><X size={16} /></button>
              </div>
              <form onSubmit={handleCreateBranch} className="modal-body">
                {branchError && (
                  <div style={{ marginBottom: '12px', padding: '8px 12px', borderRadius: '6px', backgroundColor: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444', fontSize: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                    <span>{branchError}</span>
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">Outlet / Branch Name *</label>
                  <input type="text" required className="form-input" placeholder="e.g. DHA Phase 5 Outlet" value={newBranchName} onChange={(e) => setNewBranchName(e.target.value)} autoFocus />
                </div>
                <div className="form-group">
                  <label className="form-label">City *</label>
                  <input type="text" required className="form-input" value={newBranchCity} onChange={(e) => setNewBranchCity(e.target.value)} />
                </div>
                <div className="modal-footer" style={{ padding: 0, marginTop: '14px' }}>
                  <button type="button" className="btn-secondary" onClick={() => setShowAddBranchModal(false)}>Cancel</button>
                  <button type="submit" className="btn-primary">Create Outlet</button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
