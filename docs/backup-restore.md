# Backup, Verification & Disaster Recovery — BillMate POS

## 1. Purpose
This document defines the automated local backup routines, integrity verification algorithms, cloud disaster recovery, and point-in-time restore procedures for **BillMate POS**.

## 2. Scope
Applies to the local SQLite database snapshots on Desktop POS terminals, rotation policies, checksum verification, and cloud PostgreSQL database backup management.

## 3. Local SQLite Backup Engine Architecture

Because SQLite uses Write-Ahead Logging (`WAL`), directly copying the `.sqlite` file while active can result in corrupted snapshots. BillMate utilizes SQLite's native **Online Backup API** (`sqlite3_backup_init` / `VACUUM INTO`):

```sql
-- Safe atomic online backup statement executed inside Better-SQLite3
VACUUM INTO 'C:/BillMate/backups/billmate_pos_backup_20260831_190000.sqlite';
```

## 4. Backup Schedule & Retention Policy

| Trigger | Schedule / Event | Destination | Retention Period |
| :--- | :--- | :--- | :--- |
| **Shift Close Backup** | Automatic upon every Shift / Z-Report finalization | `LOCAL_APP_DATA/backups/daily/` | Keep last 30 daily snapshots |
| **Hourly Rolling Snapshot** | Every 60 minutes in background | `LOCAL_APP_DATA/backups/hourly/` | Keep last 24 hourly snapshots |
| **Pre-Migration Backup** | Automatic before applying any DB migration | `LOCAL_APP_DATA/backups/migrations/` | Keep indefinitely |
| **External USB Export** | One-click manual backup to external drive | Removable Drive (e.g. `E:/Backups/`) | Managed by merchant |
| **Cloud Disaster Sync** | Continuous asynchronous outbox stream | Cloud PostgreSQL DB | Full historical retention |

## 5. Automated Backup Verification Pipeline
A backup that cannot be restored is useless. BillMate executes an automated 3-step verification test on every created snapshot:

```mermaid
graph TD
    CreateBackup[VACUUM INTO Backup File] --> GenSHA[Generate SHA-256 Checksum]
    GenSHA --> TempMount[Mount Backup in Isolated Temp In-Memory DB]
    TempMount --> IntegrityCheck[Execute PRAGMA integrity_check]
    IntegrityCheck -->|OK| VerifyCount[Verify Row Count Parity vs Master]
    VerifyCount -->|Pass| BackupValid[Mark Backup Status: VERIFIED]
    IntegrityCheck -->|Error| BackupFail[Alert Store Admin: BACKUP CORRUPTED]
    VerifyCount -->|Mismatch| BackupFail
```

## 6. Disaster Recovery & Restore Procedure
1. **Manual / Emergency Restore via UI**:
   - Navigate to `Settings -> Database -> Restore`.
   - Select verified backup from the list or browse external disk.
   - Enter Owner / Super Admin credentials.
   - POS locks cashier interface, cleanly closes active SQLite connections, creates a pre-restore safety dump, substitutes the database file, applies pending migrations, and reboots Electron.
2. **Cloud Full Re-Hydration**:
   - If a terminal suffered total physical SSD failure, a new replacement POS terminal can be provisioned.
   - Merchant enters Store Code & Terminal ID $\rightarrow$ App downloads entire product catalog, customers, and active shift state from Cloud PostgreSQL in $< 60\text{s}$.

## 7. Failure Cases & Exceptions
- **Disk Full during Backup**: System checks for $> 500\text{MB}$ available disk space before initiating backup. If storage is low, older unverified backups are pruned; if still insufficient, an alert is displayed.

## 8. Security Considerations
- Exported local backups are encrypted using AES-GCM-256 with a store recovery key to prevent theft of customer or sales data from physical USB drives.

## 9. Testing Requirements
- Automated test creating a backup, intentionally corrupting bits in a copy, and asserting verification detects corruption.
- Full restore integration test verifying database consistency after restore.

## 10. Acceptance Criteria
- SQLite backup completes in $< 200\text{ms}$ on a 50MB database without freezing checkout UI.
- Integrity verification passes on 100% of generated backups.

## 11. Open Decisions
- *Automated Cloud S3/R2 Backup Upload*: Enabled in Cloud tier for automatic encrypted offsite storage.

## 12. Dependencies
- `better-sqlite3`, `@billmate/utils`.
