import React, { useState, useEffect } from 'react';
import { Cpu, Printer, CreditCard, Scale, Monitor, CheckCircle, AlertTriangle, Play } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';

export const HardwareSettingsTab: React.FC = () => {
  // Printer state
  const [printerType, setPrinterType] = useState<'VIRTUAL' | 'NETWORK_TCP' | 'SERIAL' | 'SPOOLER'>('VIRTUAL');
  const [printerHost, setPrinterHost] = useState('192.168.1.100');
  const [printerPort, setPrinterPort] = useState(9100);
  const [serialPath, setSerialPath] = useState('COM1');
  const [spoolerName, setSpoolerName] = useState('');
  const [paperSize, setPaperSize] = useState<'80MM' | '58MM'>('80MM');
  const [isPrinting, setIsPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);

  // Cash Drawer state
  const [autoKickDrawer, setAutoKickDrawer] = useState(true);
  const [drawerPin, setDrawerPin] = useState<0 | 1>(0);
  const [drawerStatus, setDrawerStatus] = useState<string | null>(null);

  // Scale state
  const [scaleProtocol, setScaleProtocol] = useState('GENERIC_ASCII');
  const [simulatedWeight, setSimulatedWeight] = useState('1.250');

  // Customer Display state
  const [vfdEnabled, setVfdEnabled] = useState(true);

  useEffect(() => {
    POSBridge.hardware.getConfig().then((cfg: any) => {
      if (!cfg) return;
      if (cfg.printerType) setPrinterType(cfg.printerType);
      if (cfg.printerHost) setPrinterHost(cfg.printerHost);
      if (cfg.printerPort) setPrinterPort(cfg.printerPort);
      if (cfg.serialPath) setSerialPath(cfg.serialPath);
      if (cfg.spoolerName !== undefined) setSpoolerName(cfg.spoolerName);
      if (cfg.paperSize) setPaperSize(cfg.paperSize);
      if (cfg.autoKickDrawer !== undefined) setAutoKickDrawer(Boolean(cfg.autoKickDrawer));
      if (cfg.drawerPin !== undefined) setDrawerPin(cfg.drawerPin);
      if (cfg.scaleProtocol) setScaleProtocol(cfg.scaleProtocol);
      if (cfg.customerDisplayEnabled !== undefined) setVfdEnabled(Boolean(cfg.customerDisplayEnabled));
    }).catch(() => {});
  }, []);

  const handleSaveHardware = async () => {
    const res = await POSBridge.hardware.saveConfig({
      printerType,
      printerHost,
      printerPort,
      serialPath,
      spoolerName,
      paperSize,
      autoKickDrawer,
      drawerPin,
      scaleProtocol,
      customerDisplayEnabled: vfdEnabled
    });
    if (res?.success) {
      setPrintStatus('Hardware driver configuration saved & active on this terminal.');
    }
  };

  const handleTestPrint = async () => {
    setIsPrinting(true);
    setPrintStatus(null);
    try {
      const res = await POSBridge.hardware.testPrint('Billmate POS Terminal');
      if (res.success) {
        setPrintStatus(`Test print sent successfully (${res.bytesWritten} bytes ${res.simulated ? '- Virtual Driver' : ''})`);
      } else {
        setPrintStatus(`Print failed: ${res.error}`);
      }
    } catch (err: any) {
      setPrintStatus(`Error: ${err.message}`);
    } finally {
      setIsPrinting(false);
    }
  };

  const handleTestDrawerKick = async () => {
    try {
      const res = await POSBridge.hardware.kickDrawer(drawerPin);
      if (res.success) {
        setDrawerStatus(`Cash drawer pulse emitted (Pin ${drawerPin === 0 ? '2' : '5'})`);
      } else {
        setDrawerStatus(`Drawer error: ${res.error}`);
      }
    } catch (err: any) {
      setDrawerStatus(`Error: ${err.message}`);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '16px', overflowY: 'auto' }}>
      
      {/* 1. ESC/POS Thermal Receipt Printer */}
      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
          <Printer size={18} color="var(--accent-cyan)" />
          <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Thermal Receipt Printer
          </h3>
        </div>

        <div className="form-group">
          <label className="form-label">Connection Interface</label>
          <select
            className="form-select"
            value={printerType}
            onChange={(e) => setPrinterType(e.target.value as any)}
          >
            <option value="VIRTUAL">Virtual / Browser Print Preview</option>
            <option value="SPOOLER">Windows USB / OS Print Spooler</option>
            <option value="NETWORK_TCP">Network Thermal (Ethernet / WiFi RAW 9100)</option>
            <option value="SERIAL">Direct USB / Serial COM Port</option>
          </select>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label">
              {printerType === 'SERIAL' ? 'COM Port (e.g. COM1)' : printerType === 'SPOOLER' ? 'Windows Printer Name (Blank = Default)' : 'Printer IP Host'}
            </label>
            <input
              type="text"
              className="form-input mono"
              value={printerType === 'SERIAL' ? serialPath : printerType === 'SPOOLER' ? spoolerName : printerHost}
              onChange={(e) => {
                if (printerType === 'SERIAL') setSerialPath(e.target.value);
                else if (printerType === 'SPOOLER') setSpoolerName(e.target.value);
                else setPrinterHost(e.target.value);
              }}
              disabled={printerType === 'VIRTUAL'}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Paper Width</label>
            <select
              className="form-select"
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as any)}
            >
              <option value="80MM">Standard 80mm Roll (48 col)</option>
              <option value="58MM">Compact 58mm Roll (32 col)</option>
            </select>
          </div>
        </div>

        {printStatus && (
          <div style={{
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            borderRadius: '6px',
            padding: '8px 12px',
            color: '#10b981',
            fontSize: '11px',
            marginBottom: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}>
            <CheckCircle size={14} />
            <span>{printStatus}</span>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleSaveHardware}
            style={{ padding: '10px', fontWeight: 700 }}
          >
            Save Driver Config
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={handleTestPrint}
            disabled={isPrinting}
            style={{ padding: '10px', fontWeight: 700 }}
          >
            <Play size={13} />
            <span>{isPrinting ? 'Sending...' : 'Test Print'}</span>
          </button>
        </div>
      </div>

      {/* 2. Cash Drawer RJ11 / RJ12 Kick Pulse */}
      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
          <CreditCard size={18} color="var(--accent-cyan)" />
          <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Cash Drawer Solenoid
          </h3>
        </div>

        <div className="form-group">
          <label className="form-label">RJ11 Solenoid Pin</label>
          <select
            className="form-select"
            value={drawerPin}
            onChange={(e) => setDrawerPin(Number(e.target.value) as any)}
          >
            <option value={0}>Pin 2 (Standard Epson / Star Drawer)</option>
            <option value={1}>Pin 5 (Secondary Multi-Drawer)</option>
          </select>
        </div>

        <div className="form-group">
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoKickDrawer}
              onChange={(e) => setAutoKickDrawer(e.target.checked)}
            />
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Auto-kick drawer on cash tender transactions</span>
          </label>
        </div>

        {drawerStatus && (
          <div style={{
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            borderRadius: '6px',
            padding: '8px 12px',
            color: '#10b981',
            fontSize: '11px',
            marginBottom: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}>
            <CheckCircle size={14} />
            <span>{drawerStatus}</span>
          </div>
        )}

        <button
          type="button"
          className="btn-secondary"
          onClick={handleTestDrawerKick}
          style={{ width: '100%', padding: '10px', fontWeight: 700 }}
        >
          <Play size={13} />
          <span>Pulse Solenoid (Open Cash Drawer)</span>
        </button>
      </div>

      {/* 3. RS232 Electronic Weighing Scale */}
      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
          <Scale size={18} color="var(--accent-cyan)" />
          <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            Digital Weighing Scale
          </h3>
        </div>

        <div className="form-group">
          <label className="form-label">Scale Communication Protocol</label>
          <select
            className="form-select"
            value={scaleProtocol}
            onChange={(e) => setScaleProtocol(e.target.value)}
          >
            <option value="GENERIC_ASCII">Standard Continuous ASCII</option>
            <option value="TOLEDO_8217">Mettler Toledo / Datalogic Scanner-Scale</option>
            <option value="CAS_PD2">CAS PD-II POS Scale</option>
          </select>
        </div>

        <div style={{ padding: '14px', backgroundColor: 'var(--bg-surface-elevated)', borderRadius: '8px', textAlign: 'center' }}>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '4px' }}>Live Scale Feed</div>
          <div className="mono" style={{ fontSize: '28px', fontWeight: 800, color: '#10b981' }}>
            {simulatedWeight} <span style={{ fontSize: '14px' }}>KG</span>
          </div>
          <div style={{ display: 'flex', gap: '6px', marginTop: '8px', justifyContent: 'center' }}>
            <input
              type="number"
              step="0.05"
              min="0"
              className="form-input mono"
              style={{ width: '90px', height: '28px', fontSize: '12px', textAlign: 'center' }}
              value={simulatedWeight}
              onChange={(e) => setSimulatedWeight(e.target.value)}
            />
            <button
              type="button"
              className="btn-secondary"
              style={{ height: '28px', fontSize: '11px', padding: '0 10px' }}
              onClick={() => POSBridge.hardware.injectScaleWeight(Number(simulatedWeight) || 0)}
            >
              Set Scale Tare/Feed
            </button>
          </div>
        </div>
      </div>

      {/* 4. Pole VFD Customer Display */}
      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: '10px', padding: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
          <Monitor size={18} color="var(--accent-cyan)" />
          <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
            VFD 2x20 Customer Display
          </h3>
        </div>

        <div className="form-group">
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={vfdEnabled}
              onChange={(e) => setVfdEnabled(e.target.checked)}
            />
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Enable 2-Line Pole Customer Display</span>
          </label>
        </div>

        <div style={{
          backgroundColor: '#041014',
          color: '#00ffc8',
          fontFamily: 'Courier New, monospace',
          padding: '12px 16px',
          borderRadius: '6px',
          border: '1px solid #005b4c',
          boxShadow: '0 0 15px rgba(0, 255, 200, 0.1)',
          fontSize: '13px',
          letterSpacing: '0.08em',
          lineHeight: '1.6'
        }}>
          <div>WELCOME TO MART   </div>
          <div>READY FOR SALE   </div>
        </div>
      </div>

    </div>
  );
};
