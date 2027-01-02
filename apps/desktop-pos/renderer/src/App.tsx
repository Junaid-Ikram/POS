import React, { useState, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ActivationScreen } from './components/ActivationScreen.tsx';
import { StoreOnboardingWizard } from './components/StoreOnboardingWizard.tsx';
import { PinLoginScreen } from './components/PinLoginScreen.tsx';
import { AdminHubScreen } from './components/AdminHubScreen.tsx';
import { ShiftOpenModal } from './components/ShiftOpenModal.tsx';
import { POSMainScreen } from './components/POSMainScreen.tsx';
import { RestaurantFloorView } from './components/restaurant/RestaurantFloorView.tsx';
import { KitchenDisplayScreen } from './components/restaurant/KitchenDisplayScreen.tsx';
import { OfflineLockoutScreen } from './components/OfflineLockoutScreen.tsx';
import { WindowTitleBar } from './components/WindowTitleBar.tsx';
import { AboutAndUpdatesModal } from './components/AboutAndUpdatesModal.tsx';
import { POSBridge } from './api/pos-bridge.ts';
import { EntitlementService } from './services/entitlement.ts';

export type AppFlowState =
  | 'CHECKING'
  | 'ACTIVATION_REQUIRED'
  | 'LEASE_EXPIRED'
  | 'ONBOARDING_REQUIRED'
  | 'PIN_LOGIN'
  | 'ADMIN_HUB'
  | 'ACTIVE_POS'
  | 'WAITER_FLOOR'
  | 'KITCHEN_DISPLAY';

export function App() {
  const [flowState, setFlowState] = useState<AppFlowState>('CHECKING');
  const [leaseError, setLeaseError] = useState<string | null>(null);
  const [lockoutErrorCode, setLockoutErrorCode] = useState<string | undefined>(undefined);
  const [licensePayload, setLicensePayload] = useState<any>(null);
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [currentShift, setCurrentShift] = useState<any | null>(null);
  const [showShiftOpenModal, setShowShiftOpenModal] = useState<boolean>(false);
  const [terminalRegisterId, setTerminalRegisterId] = useState<string>('REG-01');
  const [appVersion, setAppVersion] = useState<string>('1.0.3');
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null);
  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);

  useEffect(() => {
    const win = window as any;
    if (win.billmateLicensing?.getDeviceInfo) {
      win.billmateLicensing.getDeviceInfo().then((info: any) => {
        if (info?.deviceId) {
          localStorage.setItem('billmate_terminal_device_id', info.deviceId);
          setTerminalRegisterId(`REG-${String(info.deviceId).slice(-4).toUpperCase()}`);
        }
      }).catch(() => { });
    } else {
      const browserDev = localStorage.getItem('billmate_device_id') || 'WEB1';
      setTerminalRegisterId(`REG-${browserDev.slice(-4).toUpperCase()}`);
    }
  }, []);

  // Real-time Authority Heartbeat Validation
  const validateLicenseOnline = async (artifact: any): Promise<{ isValid: boolean; status: string; error?: string }> => {
    if (!artifact?.payload?.license_id) {
      return { isValid: false, status: 'NO_LICENSE', error: 'No license artifact found.' };
    }
    const devId = localStorage.getItem('billmate_terminal_device_id') || artifact.payload.device_binding?.device_id || 'dev_terminal_01';
    const rawStoredUrl = localStorage.getItem('billmate_authority_url') || '';
    const authorityUrl =
      !rawStoredUrl || /^https?:\/\/(localhost|127\.0\.0\.1)(:4000)?\/?$/i.test(rawStoredUrl.trim())
        ? 'http://161.97.163.157:4000'
        : rawStoredUrl;

    try {
      const res = await fetch(`${authorityUrl}/api/v1/licensing/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseId: artifact.payload.license_id,
          deviceId: devId
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.data) {
          const serverStatus = data.data.status;
          if (serverStatus !== 'ACTIVE') {
            return {
              isValid: false,
              status: serverStatus,
              error: `License (${artifact.payload.license_key || artifact.payload.license_id}) has been ${serverStatus} by the License Authority.`
            };
          }
          return { isValid: true, status: 'ACTIVE' };
        }
      } else if (res.status === 404 || res.status === 400) {
        return {
          isValid: false,
          status: 'INVALID',
          error: 'License was not found on the License Authority server. Please activate with a valid commercial license.'
        };
      }
    } catch {
      // Authority server unreachable (offline terminal): allow offline grace if valid artifact payload exists
    }
    return { isValid: true, status: artifact.payload.status || 'ACTIVE' };
  };

  // 1. License & Onboarding Check on Cold Start
  const checkStatus = async () => {
    try {
      const win = window as any;
      if (win.billmateLicensing?.getLicenseStatus) {
        const result = await win.billmateLicensing.getLicenseStatus();
        if (result.isValid && result.payload) {
          setLicensePayload(result.payload);

          // Check if Store & Admin are configured
          const onboardingStatus = await POSBridge.onboarding.getStatus();
          if (onboardingStatus.isConfigured) {
            setFlowState('PIN_LOGIN');
          } else {
            setFlowState('ONBOARDING_REQUIRED');
          }
          return;
        } else if (result.errorCode === 'LEASE_EXPIRED' || result.errorCode === 'CLOCK_ROLLBACK') {
          setLockoutErrorCode(result.errorCode);
          setLeaseError(
            result.errorMessage ||
              (result.errorCode === 'CLOCK_ROLLBACK'
                ? 'System clock rollback detected. Correct system date/time or sync online.'
                : 'Offline lease authorization period expired.')
          );
          setFlowState('LEASE_EXPIRED');
          return;
        } else {
          if (result.errorMessage && result.errorCode && result.errorCode !== 'NO_LICENSE') {
            localStorage.setItem('billmate_license_revoked_notice', result.errorMessage);
          }
          setLicensePayload(null);
          setFlowState('ACTIVATION_REQUIRED');
          return;
        }
      } else {
        // Web Browser Preview Mode
        const cachedRaw = localStorage.getItem('billmate_license_artifact');
        if (cachedRaw) {
          try {
            const cachedArtifact = JSON.parse(cachedRaw);
            if (cachedArtifact?.payload) {
              // Live Authority Validation
              const val = await validateLicenseOnline(cachedArtifact);
              if (!val.isValid) {
                console.warn(`Terminal license is ${val.status}. Revoking local access.`);
                localStorage.removeItem('billmate_license_artifact');
                localStorage.setItem('billmate_license_revoked_notice', val.error || 'Commercial license has been revoked.');
                setLicensePayload(null);
                setFlowState('ACTIVATION_REQUIRED');
                return;
              }

              // License is valid and active
              localStorage.removeItem('billmate_license_revoked_notice');
              setLicensePayload(cachedArtifact.payload);
              const onboardingStatus = await POSBridge.onboarding.getStatus();
              if (onboardingStatus.isConfigured) {
                setFlowState('PIN_LOGIN');
              } else {
                setFlowState('ONBOARDING_REQUIRED');
              }
              return;
            }
          } catch {
            // invalid json fallback
          }
        }
      }
      setFlowState('ACTIVATION_REQUIRED');
    } catch {
      setFlowState('ACTIVATION_REQUIRED');
    }
  };

  useEffect(() => {
    checkStatus();

    const win = window as any;
    const unbinds: Array<() => void> = [];

    if (win.billmateLicensing?.onLicenseRevoked) {
      const unbindRevoked = win.billmateLicensing.onLicenseRevoked((data: any) => {
        const reason = data?.reason || 'License does not exist or has been revoked by the License Authority.';
        localStorage.setItem('billmate_license_revoked_notice', reason);
        setLeaseError(reason);
        setLicensePayload(null);
        setCurrentUser(null);
        setCurrentShift(null);
        setFlowState('ACTIVATION_REQUIRED');
      });
      unbinds.push(unbindRevoked);
    }

    // Global real-time replication listener (Central Server + LAN/Wi-Fi Mesh)
    if (win.billmateAPI?.sync?.onReplicated) {
      const unbindSync = win.billmateAPI.sync.onReplicated(async (data: any) => {
        window.dispatchEvent(new CustomEvent('billmate:sync-replicated', { detail: data }));
        window.dispatchEvent(new CustomEvent('billmate:products-updated', { detail: data }));
      });
      unbinds.push(unbindSync);
    }

    (POSBridge as any).system?.getAppInfo?.().then((info: any) => {
      if (info?.version) setAppVersion(info.version);
    }).catch(() => {});

    (POSBridge as any).updates?.getStatus?.().then((st: any) => {
      if (st?.updateAvailable && !st?.suppressedByUser && st?.latestVersion) {
        setUpdateAvailableVersion(st.latestVersion);
      }
    }).catch(() => {});

    if (win.billmateUpdates?.onStatusChanged) {
      unbinds.push(
        win.billmateUpdates.onStatusChanged((st: any) => {
          if (st?.updateAvailable && !st?.suppressedByUser && st?.latestVersion) {
            setUpdateAvailableVersion(st.latestVersion);
          } else {
            setUpdateAvailableVersion(null);
          }
        })
      );
    }

    if (win.billmateUpdates?.onOpenModalRequested) {
      unbinds.push(
        win.billmateUpdates.onOpenModalRequested(() => {
          setShowAboutModal(true);
        })
      );
    }

    const onWindowError = (ev: ErrorEvent) => {
      (POSBridge as any).diagnostics?.captureRuntimeError?.({
        category: 'RUNTIME_ERROR',
        affectedModule: 'RENDERER_UI',
        title: ev.message || 'Unhandled Renderer Exception',
        errorMessage: ev.message || 'Unknown renderer error',
        errorStack: ev.error?.stack || `${ev.filename || ''}:${ev.lineno || 0}`
      });
    };
    const onUnhandledRejection = (ev: PromiseRejectionEvent) => {
      const msg = ev.reason?.message || String(ev.reason || 'Unhandled Promise Rejection');
      (POSBridge as any).diagnostics?.captureRuntimeError?.({
        category: 'RUNTIME_ERROR',
        affectedModule: 'RENDERER_ASYNC',
        title: `Unhandled Promise Rejection: ${msg.slice(0, 90)}`,
        errorMessage: msg,
        errorStack: ev.reason?.stack || ''
      });
    };
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    unbinds.push(() => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    });

    return () => {
      unbinds.forEach((fn) => {
        try { fn(); } catch { /* ignore */ }
      });
    };
  }, []);

  // Auto-skip Onboarding Wizard in real-time if primary terminal completes setup while this terminal is waiting
  useEffect(() => {
    if (flowState !== 'ONBOARDING_REQUIRED') return;

    const recheckOnboarding = async () => {
      try {
        const status = await POSBridge.onboarding.getStatus();
        if (status.isConfigured) {
          setFlowState('PIN_LOGIN');
        }
      } catch { /* ignore */ }
    };

    window.addEventListener('billmate:sync-replicated', recheckOnboarding);
    const poll = setInterval(recheckOnboarding, 3500);

    return () => {
      window.removeEventListener('billmate:sync-replicated', recheckOnboarding);
      clearInterval(poll);
    };
  }, [flowState]);

  // Periodic Live License Heartbeat & Immediate Revocation Enforcement
  useEffect(() => {
    if (flowState === 'ACTIVATION_REQUIRED' || flowState === 'CHECKING') return;

    const performHeartbeat = async () => {
      const win = window as any;
      if (win.billmateLicensing?.renewLeaseNow) {
        const renewRes = await win.billmateLicensing.renewLeaseNow().catch(() => null);
        if (renewRes?.refresh?.invalidated) {
          const reason =
            renewRes.refresh.message ||
            'License does not exist or was revoked on the License Authority.';
          localStorage.setItem('billmate_license_revoked_notice', reason);
          setLeaseError(reason);
          setLicensePayload(null);
          setCurrentUser(null);
          setCurrentShift(null);
          setFlowState('ACTIVATION_REQUIRED');
          return;
        }

        // Enforce mid-session offline lease expiry, clock rollback & any license invalidation
        if (win.billmateLicensing.getLicenseStatus && flowState !== 'LEASE_EXPIRED') {
          try {
            const liveStatus = await win.billmateLicensing.getLicenseStatus();
            if (!liveStatus.isValid) {
              if (liveStatus.errorCode === 'LEASE_EXPIRED' || liveStatus.errorCode === 'CLOCK_ROLLBACK') {
                setLockoutErrorCode(liveStatus.errorCode);
                setLeaseError(liveStatus.errorMessage || 'Offline lease expired.');
                setFlowState('LEASE_EXPIRED');
                return;
              }
              const reason = liveStatus.errorMessage || 'License is no longer valid on the License Authority.';
              localStorage.setItem('billmate_license_revoked_notice', reason);
              setLeaseError(reason);
              setLicensePayload(null);
              setCurrentUser(null);
              setCurrentShift(null);
              setFlowState('ACTIVATION_REQUIRED');
              return;
            } else if (liveStatus.payload) {
              setLicensePayload(liveStatus.payload);
              // If Authority reassigned this license into one of the 4 trade/computer business types,
              // immediately exit thermal Cashier Station (ACTIVE_POS) into the Trade / Counter Admin Hub!
              if (
                flowState === 'ACTIVE_POS' &&
                EntitlementService.isFeatureLicensed(liveStatus.payload, 'trade_electronics')
              ) {
                setFlowState('ADMIN_HUB');
              }
            }
          } catch { /* ignore */ }
        }
        return;
      }

      const cachedRaw = localStorage.getItem('billmate_license_artifact');
      if (!cachedRaw) return;
      try {
        const cachedArtifact = JSON.parse(cachedRaw);
        const val = await validateLicenseOnline(cachedArtifact);
        if (!val.isValid) {
          console.warn(`License ${val.status} detected during active session. Terminating access.`);
          localStorage.removeItem('billmate_license_artifact');
          localStorage.setItem('billmate_license_revoked_notice', val.error || 'License has been revoked by the license authority.');
          setLicensePayload(null);
          setCurrentUser(null);
          setCurrentShift(null);
          setFlowState('ACTIVATION_REQUIRED');
        }
      } catch {
        // Ignored
      }
    };

    const interval = setInterval(performHeartbeat, 15000);
    window.addEventListener('focus', performHeartbeat);
    window.addEventListener('online', performHeartbeat);
    window.addEventListener('storage', performHeartbeat);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', performHeartbeat);
      window.removeEventListener('online', performHeartbeat);
      window.removeEventListener('storage', performHeartbeat);
    };
  }, [flowState]);

  // 2. License Activated
  const handleActivated = async (payload: any) => {
    setLicensePayload(payload);
    try {
      const onboardingStatus = await POSBridge.onboarding.getStatus();
      if (onboardingStatus.isConfigured) {
        setFlowState('PIN_LOGIN');
      } else {
        setFlowState('ONBOARDING_REQUIRED');
      }
    } catch {
      setFlowState('ONBOARDING_REQUIRED');
    }
  };

  // 3. Store Onboarding Completed
  const handleOnboardingCompleted = (adminUser: any) => {
    setCurrentUser(adminUser);
    setFlowState('ADMIN_HUB');
  };

  // 4. Operator Logged In with PIN — Deterministic License + Role + Permission Routing
  const handleLoginSuccess = async (user: any) => {
    const dest = EntitlementService.resolvePostLoginDestination(licensePayload, user);
    if (dest.error) {
      setLeaseError(dest.error);
      setTimeout(() => setLeaseError(null), 5000);
      return;
    }

    setCurrentUser(user);

    if (dest.route === 'ADMIN_HUB') {
      setFlowState('ADMIN_HUB');
      return;
    }
    if (dest.route === 'WAITER_FLOOR') {
      setFlowState('WAITER_FLOOR');
      return;
    }
    if (dest.route === 'KITCHEN_DISPLAY') {
      setFlowState('KITCHEN_DISPLAY');
      return;
    }

    await launchCashierRegister(user);
  };

  const launchCashierRegister = async (user: any) => {
    const storeId = user.storeId || licensePayload?.business_id || 'store_default';
    try {
      const settings = await POSBridge.settings.get(storeId);
      const resolvedStoreId = settings?.storeId || storeId;
      const shiftMode = settings?.shiftMode || 'DISABLED';

      if (shiftMode === 'DISABLED') {
        const ensured = await POSBridge.shifts.ensureDefault(resolvedStoreId, terminalRegisterId, user.id);
        setCurrentShift(ensured?.shift || {
          id: '',
          storeId: resolvedStoreId,
          registerId: terminalRegisterId,
          userId: user.id,
          status: 'OPEN',
          openingFloatCents: 0
        });
        setShowShiftOpenModal(false);
        setFlowState('ACTIVE_POS');
        return;
      }

      const activeShift = await POSBridge.shifts.getCurrent(resolvedStoreId, terminalRegisterId);
      if (activeShift && activeShift.status === 'OPEN') {
        setCurrentShift(activeShift);
        setShowShiftOpenModal(false);
        setFlowState('ACTIVE_POS');
      } else {
        setCurrentShift({
          id: '',
          storeId: resolvedStoreId,
          registerId: terminalRegisterId,
          userId: user.id,
          status: 'PENDING_OPEN',
          openingFloatCents: 0
        });
        setShowShiftOpenModal(true);
        setFlowState('ACTIVE_POS');
      }
    } catch {
      setCurrentShift({
        id: '',
        storeId,
        registerId: terminalRegisterId,
        userId: user.id,
        status: 'PENDING_OPEN',
        openingFloatCents: 0
      });
      setShowShiftOpenModal(true);
      setFlowState('ACTIVE_POS');
    }
  };

  const handleShiftOpened = (shift: any) => {
    setCurrentShift(shift);
    setShowShiftOpenModal(false);
  };

  const handleShiftClosed = () => {
    setCurrentShift(null);
    setShowShiftOpenModal(true);
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setFlowState('PIN_LOGIN');
  };

  const renderActiveScreen = () => {
    if (flowState === 'CHECKING') {
      return (
        <div className="activation-wrapper">
          <div style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
            Verifying Billmate POS offline license...
          </div>
        </div>
      );
    }

    if (flowState === 'ACTIVATION_REQUIRED') {
      return (
        <>
          {leaseError && (
            <div style={{ position: 'fixed', top: '46px', left: '50%', transform: 'translateX(-50%)', zIndex: 9999, padding: '10px 18px', borderRadius: '8px', backgroundColor: '#ef4444', color: '#fff', fontSize: '12px', fontWeight: 700, boxShadow: '0 8px 24px rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertTriangle size={15} />
              <span>{leaseError}</span>
            </div>
          )}
          <ActivationScreen
            onActivated={(payload) => {
              setLeaseError(null);
              handleActivated(payload);
            }}
          />
        </>
      );
    }

    if (flowState === 'LEASE_EXPIRED') {
      return (
        <OfflineLockoutScreen
          errorCode={lockoutErrorCode}
          errorMessage={leaseError || undefined}
          onUnlockSuccess={() => {
            setLeaseError(null);
            setLockoutErrorCode(undefined);
            checkStatus();
          }}
        />
      );
    }

    if (flowState === 'ONBOARDING_REQUIRED') {
      return (
        <StoreOnboardingWizard
          licensePayload={licensePayload}
          onCompleted={handleOnboardingCompleted}
        />
      );
    }

    if (flowState === 'PIN_LOGIN') {
      return (
        <>
          {leaseError && (
            <div style={{ position: 'fixed', top: '46px', left: '50%', transform: 'translateX(-50%)', zIndex: 9999, padding: '10px 18px', borderRadius: '8px', backgroundColor: '#ef4444', color: '#fff', fontSize: '12px', fontWeight: 700, boxShadow: '0 8px 24px rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <AlertTriangle size={15} />
              <span>{leaseError}</span>
            </div>
          )}
          <PinLoginScreen
            licensePayload={licensePayload}
            onLoginSuccess={handleLoginSuccess}
          />
        </>
      );
    }

    if (flowState === 'ADMIN_HUB' && currentUser) {
      return (
        <AdminHubScreen
          user={currentUser}
          licensePayload={licensePayload}
          onOpenCashierRegister={() => launchCashierRegister(currentUser)}
          onLogout={handleLogout}
        />
      );
    }

    if (flowState === 'WAITER_FLOOR' && currentUser) {
      return (
        <RestaurantFloorView
          currentUser={currentUser}
          onBackToRegister={handleLogout}
        />
      );
    }

    if (flowState === 'KITCHEN_DISPLAY' && currentUser) {
      return (
        <KitchenDisplayScreen
          currentUser={currentUser}
          onLogout={handleLogout}
        />
      );
    }

    return (
      <>
        <POSMainScreen
          user={currentUser}
          shift={currentShift}
          licensePayload={licensePayload}
          onLogout={handleLogout}
          onShiftClosed={handleShiftClosed}
          onBackToAdminHub={
            currentUser && EntitlementService.resolvePostLoginDestination(licensePayload, currentUser).route === 'ADMIN_HUB'
              ? () => setFlowState('ADMIN_HUB')
              : undefined
          }
        />

        {showShiftOpenModal && currentUser && (
          <ShiftOpenModal
            user={currentUser}
            storeId={currentShift?.storeId || currentUser.storeId || licensePayload?.business_id || 'store_default'}
            registerId={terminalRegisterId}
            onShiftOpened={handleShiftOpened}
          />
        )}
      </>
    );
  };

  return (
    <div className="app-shell">
      <WindowTitleBar
        storeName={licensePayload?.business_name}
        appVersion={appVersion}
        updateAvailableVersion={updateAvailableVersion}
        onOpenAboutAndUpdates={() => setShowAboutModal(true)}
      />
      <div className="app-shell-body">
        {renderActiveScreen()}
      </div>
      {showAboutModal && (
        <AboutAndUpdatesModal
          licensePayload={licensePayload}
          onClose={() => setShowAboutModal(false)}
          onStatusBroadcast={(st) => {
            if (st?.updateAvailable && !st?.suppressedByUser && st?.latestVersion) {
              setUpdateAvailableVersion(st.latestVersion);
            } else {
              setUpdateAvailableVersion(null);
            }
          }}
        />
      )}
    </div>
  );
}

export default App;
