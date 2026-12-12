# Hardware Abstraction & Peripheral Integration — BillMate POS

## 1. Purpose
This document specifies the **Hardware Abstraction Layer (HAL)** for **BillMate POS**, defining standardized interfaces, device discovery, and driver adapters for thermal receipt printers, USB/HID barcode scanners, RJ11 cash drawers, electronic weighing scales, and customer-facing pole displays.

## 2. Scope
Applies to physical peripheral interfaces managed within the Electron Main process and exposed to the Renderer via secure IPC contracts.

## 3. Hardware Interfaces & Abstraction Model

```mermaid
classDiagram
    class IHardwareDevice {
        <<interface>>
        +id: string
        +name: string
        +status: DeviceStatus
        +connect(): Promise<boolean>
        +disconnect(): Promise<void>
    }

    class IThermalPrinter {
        <<interface>>
        +paperWidth: 58mm | 80mm
        +printRaw(bytes: Uint8Array): Promise<boolean>
        +cutPaper(partial: boolean): Promise<boolean>
        +kickCashDrawer(): Promise<boolean>
        +getPrinterStatus(): Promise<PrinterStatus>
    }

    class IBarcodeScanner {
        <<interface>>
        +onBarcodeScanned(callback: (code: string) => void): void
        +setDebounceInterval(ms: number): void
    }

    class IWeighingScale {
        <<interface>>
        +readCurrentWeight(): Promise<WeightReading>
        +tareScale(): Promise<boolean>
        +zeroScale(): Promise<boolean>
    }

    class ICustomerDisplay {
        <<interface>>
        +displayItem(name: string, price: number): Promise<void>
        +displayTotal(total: number, change: number): Promise<void>
        +clear(): Promise<void>
    }

    IHardwareDevice <|-- IThermalPrinter
    IHardwareDevice <|-- IBarcodeScanner
    IHardwareDevice <|-- IWeighingScale
    IHardwareDevice <|-- ICustomerDisplay
```

## 4. Hardware Driver Adapters & Protocols

### 4.1. Thermal Printers
- **USB / Direct HID Adapter**: Connects via `node-usb` / OS raw endpoint.
- **TCP/IP Network Adapter**: Connects to standard raw socket port `9100` (Epson, Xprinter, Rongta, Black Copper).
- **Windows Spooler RAW Adapter**: Dispatches raw bytes via `win32-print` / `winspool.drv` without graphic driver rendering.

### 4.2. Barcode Scanners
- **Keyboard-Wedge Interceptor**: Listens to low-level Windows keyboard hooks / Chromium input events, measuring inter-key timing ($< 25\text{ms}$) to isolate scanner streams.
- **Virtual COM Port / Serial Adapter**: Connects via RS-232 / USB-Serial at 9600 baud for fixed presentation scanners (e.g., Honeywell, Datalogic).

### 4.3. Electronic Weighing Scales
- **Continuous Serial Protocol**: Reads continuous ASCII data streams (e.g., CAS, Avery Berkel, Toledo protocols):
  `ST,GS,+001.250kg<CR><LF>`
- **Tare / Zero Controls**: Command pulses sent over serial Tx line to calibrate zero point.

### 4.4. Cash Drawers
- **Printer-Driven RJ11 Trigger**: Standard 24V pulse triggered via printer ESC/POS opcode (`ESC p 0 25 250`).
- **Direct USB Relay**: USB trigger box using virtual COM port DTR/RTS pin toggle.

## 5. Peripheral Configuration & Test Suite
Every terminal stores hardware configuration in the local SQLite `terminal_hardware_config` table:
```json
{
  "receiptPrinter": {
    "type": "NETWORK",
    "host": "192.168.1.200",
    "port": 9100,
    "width": "80mm",
    "autoCut": true,
    "kickDrawer": true
  },
  "kitchenPrinter": {
    "type": "NETWORK",
    "host": "192.168.1.201",
    "port": 9100,
    "width": "80mm"
  },
  "scale": {
    "type": "SERIAL",
    "comPort": "COM3",
    "baudRate": 9600,
    "protocol": "CAS_STANDARD"
  }
}
```

## 6. Failure Modes & Hot-Plugging
- **USB Peripheral Disconnect**: Electron Main process monitors OS USB device arrival/removal notifications (`WM_DEVICECHANGE`). On reconnect, printer adapter rebinds automatically without requiring application restart.
- **Scale Readout Timeout**: If serial scale fails to respond within $300\text{ms}$, UI switches gracefully to manual weight entry dialog.

## 7. Security Considerations
- Hardware communication is locked inside the Main process; raw port opening or driver execution is prohibited from Renderer code.

## 8. Testing Requirements
- Mock driver fixtures simulating USB, Network, and Serial peripherals for CI/CD automated test pipelines.

## 9. Acceptance Criteria
- Hardware settings screen allows one-click "Test Print", "Test Cash Drawer", and "Test Scale Reading" with real-time feedback.

## 10. Open Decisions
- *Bluetooth BLE Printers*: Scheduled for Phase 14 to support portable mobile billing units.

## 11. Dependencies
- `ws`, `serialport` (optional module).
