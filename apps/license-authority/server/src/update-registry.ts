import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { LicenseAuthorityService } from '../../../../packages/licensing-core/src/server/license-service.ts';

export interface ReleaseNotes {
  summary: string;
  features: string[];
  improvements: string[];
  fixes: string[];
  security: string[];
}

export interface SignedReleaseManifest {
  version: string;
  channel: 'stable' | 'beta';
  publishedAt: string;
  mandatory: boolean;
  minSupportedVersion: string;
  fileName: string;
  fileSize: number;
  sha256: string;
  releaseNotes: ReleaseNotes;
  kid: string;
  signature: string;
}

export interface PublishReleaseDTO {
  version: string;
  channel?: 'stable' | 'beta';
  mandatory?: boolean;
  minSupportedVersion?: string;
  fileName?: string;
  filePath?: string;
  fileBase64?: string;
  releaseNotes?: Partial<ReleaseNotes>;
}

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);

  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function buildCanonicalSignableReleasePayload(manifest: {
  version: string;
  channel: 'stable' | 'beta';
  publishedAt: string;
  fileName: string;
  fileSize: number;
  sha256: string;
}): Record<string, unknown> {
  return {
    typ: 'BILLMATE-UPDATE-V1',
    version: manifest.version,
    channel: manifest.channel,
    publishedAt: manifest.publishedAt,
    fileName: manifest.fileName,
    fileSize: manifest.fileSize,
    sha256: manifest.sha256.toLowerCase()
  };
}

export class UpdateReleaseRegistry {
  private service: LicenseAuthorityService;
  private storageDir: string | null;
  private releases: SignedReleaseManifest[] = [];
  private inMemoryBinaries: Map<string, Buffer> = new Map();

  constructor(service: LicenseAuthorityService, storageDir?: string | null) {
    this.service = service;
    this.storageDir = storageDir === undefined
      ? path.resolve(process.cwd(), 'data', 'updates')
      : storageDir;

    if (this.storageDir) {
      try {
        fs.mkdirSync(path.join(this.storageDir, 'packages'), { recursive: true });
      } catch {
        // Fallback to in-memory if read-only fs
      }
    }

    this.initializeRegistry();
  }

  private getManifestFilePath(): string | null {
    return this.storageDir ? path.join(this.storageDir, 'releases.json') : null;
  }

  private computeFileSha256(filePath: string): { sha256: string; fileSize: number } {
    const hash = crypto.createHash('sha256');
    const buf = fs.readFileSync(filePath);
    hash.update(buf);
    return {
      sha256: hash.digest('hex'),
      fileSize: buf.length
    };
  }

  private signManifestEntry(
    entry: Omit<SignedReleaseManifest, 'kid' | 'signature'>,
    actor?: string
  ): SignedReleaseManifest {
    const signable = buildCanonicalSignableReleasePayload(entry);
    const { kid, signature } = this.service.signUpdateRelease(signable, actor);
    return {
      ...entry,
      sha256: entry.sha256.toLowerCase(),
      kid,
      signature
    };
  }

  private initializeRegistry(): void {
    const manifestPath = this.getManifestFilePath();
    if (manifestPath && fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Re-sign if active key changed or hydrate existing
          this.releases = parsed.map((r: SignedReleaseManifest) => this.signManifestEntry(r));
          return;
        }
      } catch {
        // Re-seed below
      }
    }

    // Check if built NSIS installer exists locally in monorepo release dir
    const defaultInstallerCandidates = [
      path.resolve(process.cwd(), 'apps', 'desktop-pos', 'release', 'Billmate POS Setup 1.0.0.exe'),
      path.resolve(process.cwd(), '..', '..', 'desktop-pos', 'release', 'Billmate POS Setup 1.0.0.exe')
    ];

    let v1Sha256 = crypto.createHash('sha256').update('billmate-pos-1.0.0-baseline').digest('hex');
    let v1Size = 0;
    const v1FileName = 'Billmate-POS-Setup-1.0.0.exe';

    for (const candidate of defaultInstallerCandidates) {
      if (fs.existsSync(candidate)) {
        try {
          const stats = this.computeFileSha256(candidate);
          v1Sha256 = stats.sha256;
          v1Size = stats.fileSize;
          if (this.storageDir) {
            const targetPkg = path.join(this.storageDir, 'packages', v1FileName);
            if (!fs.existsSync(targetPkg)) {
              fs.copyFileSync(candidate, targetPkg);
            }
          }
          break;
        } catch {
          // Use baseline digest
        }
      }
    }

    if (v1Size === 0) {
      const placeholderBuf = Buffer.from('BILLMATE_POS_BASELINE_1_0_0_PACKAGE', 'utf-8');
      v1Sha256 = crypto.createHash('sha256').update(placeholderBuf).digest('hex');
      v1Size = placeholderBuf.length;
      this.inMemoryBinaries.set(v1FileName, placeholderBuf);
    }

    const v095Buf = Buffer.from('BILLMATE_POS_ARCHIVE_0_9_5', 'utf-8');
    const v095Sha = crypto.createHash('sha256').update(v095Buf).digest('hex');

    const seeded: Array<Omit<SignedReleaseManifest, 'kid' | 'signature'>> = [
      {
        version: '1.0.0',
        channel: 'stable',
        publishedAt: '2026-12-05T12:00:00.000Z',
        mandatory: false,
        minSupportedVersion: '0.9.0',
        fileName: v1FileName,
        fileSize: v1Size,
        sha256: v1Sha256,
        releaseNotes: {
          summary: 'Commercial Production Release featuring bespoke POS branding, frameless desktop shell, Size x Colour Boutique inventory, and Ed25519-signed updates.',
          features: [
            'Custom frameless desktop window chrome, startup splash screen, and system tray integration',
            'Automatic and manual Ed25519-signed software update manager with resumable downloads and pre-update SQLite backup',
            'Per-combination Size x Colour inventory matrix, custom colour shade creator, and variant-specific GRN/adjustments for Boutique licenses',
            'Modern capsule-column and stepped-horizon analytics charts across Overview and Reports'
          ],
          improvements: [
            'Refined 5-theme collection (Midnight Obsidian, Pure Daylight, Nordic Frost, Emerald Graphite, Velvet Espresso) with full component consistency',
            'Multi-step commercial NSIS installation wizard with Standard/Custom setup modes and Windows startup preferences'
          ],
          fixes: [
            'Strict license-vertical feature gating across Add/Edit Product and Inventory modules',
            'Synchronized parent product stock totals automatically whenever variant combinations are adjusted or refunded'
          ],
          security: [
            'Ed25519 (RFC 8032) + SHA-256 dual verification on update packages and rolling offline terminal leases'
          ]
        }
      },
      {
        version: '0.9.5',
        channel: 'stable',
        publishedAt: '2026-11-20T09:00:00.000Z',
        mandatory: false,
        minSupportedVersion: '0.9.0',
        fileName: 'Billmate-POS-Setup-0.9.5.exe',
        fileSize: v095Buf.length,
        sha256: v095Sha,
        releaseNotes: {
          summary: 'Multi-terminal LAN/Wi-Fi mesh discovery and Central Sync Relay enhancements.',
          features: [
            'Zero-config UDP LAN broadcast discovery for local License & Sync servers',
            'Cross-network Central Sync Relay for multi-branch outlets'
          ],
          improvements: [
            'Faster SQLite WAL outbox replication and idempotent conflict resolution'
          ],
          fixes: [
            'Resolved secondary terminal onboarding hydration race condition'
          ],
          security: [
            'Per-device HMAC sync authorization tokens on relay push/pull endpoints'
          ]
        }
      }
    ];

    this.releases = seeded.map((entry) => this.signManifestEntry(entry));
    this.persistManifest();
  }

  private persistManifest(): void {
    const manifestPath = this.getManifestFilePath();
    if (!manifestPath) return;
    try {
      fs.writeFileSync(manifestPath, JSON.stringify(this.releases, null, 2), 'utf-8');
    } catch {
      // Ignore write error in ephemeral environments
    }
  }

  public getHistory(channel: 'stable' | 'beta' = 'stable'): SignedReleaseManifest[] {
    return this.releases
      .filter((r) => channel === 'beta' || r.channel === channel)
      .sort((a, b) => compareSemver(b.version, a.version));
  }

  public getLatest(channel: 'stable' | 'beta' = 'stable'): SignedReleaseManifest | null {
    const list = this.getHistory(channel);
    return list.length > 0 ? list[0] : null;
  }

  public publishRelease(dto: PublishReleaseDTO, actor: string = 'SYSTEM_ADMIN'): SignedReleaseManifest {
    const version = String(dto.version || '').trim().replace(/^v/i, '');
    if (!/^\d+\.\d+\.\d+/.test(version)) {
      throw new Error('Valid semantic version (e.g. 1.1.0) is required.');
    }

    const channel: 'stable' | 'beta' = dto.channel === 'beta' ? 'beta' : 'stable';
    const safeFileName = (dto.fileName || `Billmate-POS-Setup-${version}.exe`).replace(/[^a-zA-Z0-9._-]/g, '-');

    let binaryBuffer: Buffer | null = null;
    if (dto.fileBase64) {
      binaryBuffer = Buffer.from(dto.fileBase64, 'base64');
    } else if (dto.filePath && fs.existsSync(dto.filePath)) {
      binaryBuffer = fs.readFileSync(dto.filePath);
    }

    if (!binaryBuffer || binaryBuffer.length === 0) {
      throw new Error('Installer binary (fileBase64 or valid filePath) is required to publish a signed release.');
    }

    const sha256 = crypto.createHash('sha256').update(binaryBuffer).digest('hex');
    const fileSize = binaryBuffer.length;

    if (this.storageDir) {
      try {
        const targetPath = path.join(this.storageDir, 'packages', safeFileName);
        fs.writeFileSync(targetPath, binaryBuffer);
      } catch {
        this.inMemoryBinaries.set(safeFileName, binaryBuffer);
      }
    } else {
      this.inMemoryBinaries.set(safeFileName, binaryBuffer);
    }

    const signed = this.signManifestEntry(
      {
        version,
        channel,
        publishedAt: new Date().toISOString(),
        mandatory: Boolean(dto.mandatory),
        minSupportedVersion: dto.minSupportedVersion || '1.0.0',
        fileName: safeFileName,
        fileSize,
        sha256,
        releaseNotes: {
          summary: dto.releaseNotes?.summary || `Billmate POS v${version} software update.`,
          features: dto.releaseNotes?.features || [],
          improvements: dto.releaseNotes?.improvements || [],
          fixes: dto.releaseNotes?.fixes || [],
          security: dto.releaseNotes?.security || []
        }
      },
      actor
    );

    this.releases = [
      signed,
      ...this.releases.filter((r) => !(r.version === version && r.channel === channel))
    ].sort((a, b) => compareSemver(b.version, a.version));

    this.persistManifest();
    return signed;
  }

  public resolveBinary(fileName: string): { buffer?: Buffer; filePath?: string; size: number; sha256?: string } | null {
    const cleanName = path.basename(fileName);
    const manifestEntry = this.releases.find((r) => r.fileName === cleanName);

    if (this.inMemoryBinaries.has(cleanName)) {
      const buf = this.inMemoryBinaries.get(cleanName)!;
      return { buffer: buf, size: buf.length, sha256: manifestEntry?.sha256 };
    }

    if (this.storageDir) {
      const diskPath = path.join(this.storageDir, 'packages', cleanName);
      if (fs.existsSync(diskPath)) {
        const stat = fs.statSync(diskPath);
        return { filePath: diskPath, size: stat.size, sha256: manifestEntry?.sha256 };
      }
    }

    return null;
  }
}
