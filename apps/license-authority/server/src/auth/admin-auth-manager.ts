import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type AuthorityAdminRole = 'SUPER_ADMIN' | 'OPERATOR' | 'AUDITOR';

export interface AdminUserPublic {
  id: string;
  username: string;
  fullName: string;
  role: AuthorityAdminRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuthenticatedAdminSession {
  sessionId: string;
  userId: string;
  username: string;
  fullName: string;
  role: AuthorityAdminRole;
  expiresAt: string;
}

const INSECURE_LEGACY_DEFAULT_TOKEN = 'bmt_admin_secret_token_2026';

export class AdminAuthManager {
  private db: DatabaseSync;
  private sessionHmacSecret: Buffer;

  constructor(storagePath?: string) {
    let resolvedPath = storagePath;
    if (!resolvedPath) {
      const baseDir = process.env.APPDATA
        ? path.join(process.env.APPDATA, 'Billmate License Authority')
        : path.join(os.homedir(), '.billmate-authority');
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      resolvedPath = path.join(baseDir, 'authority-admin-auth.db');
    }

    this.db = new DatabaseSync(resolvedPath);
    this.initSchema();
    this.sessionHmacSecret = this.loadOrCreateSessionSecret();
    this.bootstrapFromEnvironmentIfConfigured();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS admin_meta (
        key TEXT PRIMARY KEY,
        val TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'SUPER_ADMIN',
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_sessions (
        session_id TEXT PRIMARY KEY,
        token_hmac TEXT NOT NULL,
        user_id TEXT NOT NULL,
        ip_address TEXT,
        expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_admin_sessions_user ON admin_sessions(user_id, revoked);
    `);
  }

  private loadOrCreateSessionSecret(): Buffer {
    if (process.env.BILLMATE_SESSION_SECRET && process.env.BILLMATE_SESSION_SECRET.length >= 32) {
      return crypto.createHash('sha256').update(process.env.BILLMATE_SESSION_SECRET).digest();
    }
    const existing = this.db.prepare(`SELECT val FROM admin_meta WHERE key = 'session_hmac_secret'`).get() as { val?: string } | undefined;
    if (existing?.val) {
      return Buffer.from(existing.val, 'hex');
    }
    const generated = crypto.randomBytes(32);
    this.db
      .prepare(`INSERT OR REPLACE INTO admin_meta (key, val) VALUES ('session_hmac_secret', ?)`)
      .run(generated.toString('hex'));
    return generated;
  }

  private hashPassword(password: string, saltHex: string): string {
    const salt = Buffer.from(saltHex, 'hex');
    return crypto
      .scryptSync(password.normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1 })
      .toString('hex');
  }

  private verifyPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
    try {
      const actual = Buffer.from(this.hashPassword(password, saltHex), 'hex');
      const expected = Buffer.from(expectedHashHex, 'hex');
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  private bootstrapFromEnvironmentIfConfigured(): void {
    const envPass = process.env.BILLMATE_ADMIN_PASSWORD?.trim();
    if (!envPass) return;
    const envUser = (process.env.BILLMATE_ADMIN_USERNAME || 'admin').trim().toLowerCase();
    const existing = this.db.prepare('SELECT id FROM admin_users WHERE username = ?').get(envUser) as { id?: string } | undefined;
    const salt = crypto.randomBytes(32).toString('hex');
    const hash = this.hashPassword(envPass, salt);
    const now = new Date().toISOString();

    if (existing?.id) {
      this.db
        .prepare('UPDATE admin_users SET password_hash = ?, salt = ?, role = ?, is_active = 1, updated_at = ? WHERE id = ?')
        .run(hash, salt, 'SUPER_ADMIN', now, existing.id);
    } else {
      this.db
        .prepare(`
          INSERT INTO admin_users (id, username, full_name, role, password_hash, salt, is_active, created_at, updated_at)
          VALUES (?, ?, 'Licensing Authority Root Admin', 'SUPER_ADMIN', ?, ?, 1, ?, ?)
        `)
        .run(`adm_${crypto.randomBytes(8).toString('hex')}`, envUser, hash, salt, now, now);
    }
  }

  public isInitialized(): boolean {
    const row = this.db.prepare('SELECT COUNT(*) as cnt FROM admin_users WHERE is_active = 1').get() as { cnt?: number };
    return Number(row?.cnt || 0) > 0;
  }

  public requiresBootstrapSetupKey(): boolean {
    return Boolean(process.env.BILLMATE_SETUP_KEY && process.env.BILLMATE_SETUP_KEY.trim().length > 0);
  }

  public setupInitialSuperAdmin(dto: {
    username: string;
    fullName?: string;
    password: string;
    setupKey?: string;
    clientIp?: string;
  }): { user: AdminUserPublic; token: string; expiresAt: string } {
    if (this.isInitialized()) {
      const err: any = new Error('Initial Super Admin setup has already been completed and is permanently locked.');
      err.code = 'ADMIN_ALREADY_INITIALIZED';
      throw err;
    }

    const requiredSetupKey = process.env.BILLMATE_SETUP_KEY?.trim();
    if (requiredSetupKey) {
      const provided = Buffer.from(String(dto.setupKey || '').trim(), 'utf-8');
      const expected = Buffer.from(requiredSetupKey, 'utf-8');
      if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
        const err: any = new Error('Invalid VPS Bootstrap Setup Key (BILLMATE_SETUP_KEY).');
        err.code = 'INVALID_SETUP_KEY';
        throw err;
      }
    }

    const username = String(dto.username || '').trim().toLowerCase();
    if (!username || username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
      throw new Error('Username must be at least 3 characters (letters, numbers, dots, underscores, or hyphens).');
    }
    if (!dto.password || dto.password.length < 10) {
      throw new Error('Administrator password must be at least 10 characters long.');
    }

    const id = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const salt = crypto.randomBytes(32).toString('hex');
    const hash = this.hashPassword(dto.password, salt);
    const now = new Date().toISOString();
    const fullName = (dto.fullName || 'Licensing Authority Super Admin').trim();

    this.db
      .prepare(`
        INSERT INTO admin_users (id, username, full_name, role, password_hash, salt, is_active, last_login_at, created_at, updated_at)
        VALUES (?, ?, ?, 'SUPER_ADMIN', ?, ?, 1, ?, ?, ?)
      `)
      .run(id, username, fullName, hash, salt, now, now, now);

    const session = this.issueSessionToken(id, dto.clientIp);
    return {
      user: {
        id,
        username,
        fullName,
        role: 'SUPER_ADMIN',
        isActive: true,
        lastLoginAt: now,
        createdAt: now
      },
      token: session.token,
      expiresAt: session.expiresAt
    };
  }

  public loginWithPassword(
    usernameInput: string,
    passwordInput: string,
    clientIp?: string
  ): { user: AdminUserPublic; token: string; expiresAt: string } {
    const username = String(usernameInput || '').trim().toLowerCase();
    const row = this.db
      .prepare('SELECT * FROM admin_users WHERE username = ? AND is_active = 1')
      .get(username) as any;

    if (!row || !this.verifyPassword(String(passwordInput || ''), row.salt, row.password_hash)) {
      const err: any = new Error('Invalid administrator username or password.');
      err.code = 'INVALID_CREDENTIALS';
      throw err;
    }

    const now = new Date().toISOString();
    this.db.prepare('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
    const session = this.issueSessionToken(row.id, clientIp);

    return {
      user: {
        id: row.id,
        username: row.username,
        fullName: row.full_name,
        role: row.role as AuthorityAdminRole,
        isActive: true,
        lastLoginAt: now,
        createdAt: row.created_at
      },
      token: session.token,
      expiresAt: session.expiresAt
    };
  }

  private issueSessionToken(userId: string, clientIp?: string, ttlHours: number = 12): { token: string; expiresAt: string } {
    const sessionId = `sess_${crypto.randomBytes(16).toString('hex')}`;
    const secretNonce = crypto.randomBytes(24).toString('base64url');
    const rawToken = `bmtsess_${sessionId}.${secretNonce}`;
    const tokenHmac = crypto.createHmac('sha256', this.sessionHmacSecret).update(rawToken).digest('hex');
    const now = Date.now();
    const expiresAt = new Date(now + ttlHours * 3600 * 1000).toISOString();

    this.db
      .prepare(`
        INSERT INTO admin_sessions (session_id, token_hmac, user_id, ip_address, expires_at, revoked, created_at)
        VALUES (?, ?, ?, ?, ?, 0, ?)
      `)
      .run(sessionId, tokenHmac, userId, clientIp || null, expiresAt, new Date(now).toISOString());

    return { token: rawToken, expiresAt };
  }

  public verifySessionToken(rawToken: string): AuthenticatedAdminSession | null {
    if (!rawToken || !rawToken.startsWith('bmtsess_')) return null;
    const dotIdx = rawToken.indexOf('.');
    if (dotIdx <= 8) return null;
    const sessionId = rawToken.slice('bmtsess_'.length, dotIdx);

    const row = this.db
      .prepare(`
        SELECT s.*, u.username, u.full_name, u.role, u.is_active
        FROM admin_sessions s
        JOIN admin_users u ON s.user_id = u.id
        WHERE s.session_id = ? AND s.revoked = 0
      `)
      .get(sessionId) as any;

    if (!row || !row.is_active) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      return null;
    }

    const expectedHmac = Buffer.from(row.token_hmac, 'hex');
    const actualHmac = crypto.createHmac('sha256', this.sessionHmacSecret).update(rawToken).digest();
    if (expectedHmac.length !== actualHmac.length || !crypto.timingSafeEqual(expectedHmac, actualHmac)) {
      return null;
    }

    return {
      sessionId: row.session_id,
      userId: row.user_id,
      username: row.username,
      fullName: row.full_name,
      role: row.role as AuthorityAdminRole,
      expiresAt: row.expires_at
    };
  }

  public revokeSessionToken(rawToken: string): void {
    if (!rawToken || !rawToken.startsWith('bmtsess_')) return;
    const dotIdx = rawToken.indexOf('.');
    if (dotIdx <= 8) return;
    const sessionId = rawToken.slice('bmtsess_'.length, dotIdx);
    this.db.prepare('UPDATE admin_sessions SET revoked = 1 WHERE session_id = ?').run(sessionId);
  }

  public changePassword(userId: string, currentPassword: string, newPassword: string): void {
    if (!newPassword || newPassword.length < 10) {
      throw new Error('New password must be at least 10 characters long.');
    }
    const row = this.db.prepare('SELECT * FROM admin_users WHERE id = ? AND is_active = 1').get(userId) as any;
    if (!row || !this.verifyPassword(currentPassword, row.salt, row.password_hash)) {
      throw new Error('Current password is incorrect.');
    }
    const nextSalt = crypto.randomBytes(32).toString('hex');
    const nextHash = this.hashPassword(newPassword, nextSalt);
    this.db
      .prepare('UPDATE admin_users SET password_hash = ?, salt = ?, updated_at = ? WHERE id = ?')
      .run(nextHash, nextSalt, new Date().toISOString(), userId);
    // Revoke existing sessions on password rotation
    this.db.prepare('UPDATE admin_sessions SET revoked = 1 WHERE user_id = ?').run(userId);
  }

  public listAdminUsers(): AdminUserPublic[] {
    const rows = this.db.prepare('SELECT * FROM admin_users ORDER BY created_at ASC').all() as any[];
    return rows.map((r) => ({
      id: r.id,
      username: r.username,
      fullName: r.full_name,
      role: r.role as AuthorityAdminRole,
      isActive: Boolean(r.is_active),
      lastLoginAt: r.last_login_at,
      createdAt: r.created_at
    }));
  }

  public createAdminUser(dto: {
    username: string;
    fullName: string;
    password: string;
    role: AuthorityAdminRole;
  }): AdminUserPublic {
    const username = String(dto.username || '').trim().toLowerCase();
    if (!username || username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
      throw new Error('Username must be at least 3 valid characters.');
    }
    if (!dto.password || dto.password.length < 10) {
      throw new Error('Password must be at least 10 characters long.');
    }
    const role: AuthorityAdminRole =
      dto.role === 'SUPER_ADMIN' || dto.role === 'OPERATOR' || dto.role === 'AUDITOR' ? dto.role : 'OPERATOR';
    const id = `adm_${crypto.randomBytes(8).toString('hex')}`;
    const salt = crypto.randomBytes(32).toString('hex');
    const hash = this.hashPassword(dto.password, salt);
    const now = new Date().toISOString();

    this.db
      .prepare(`
        INSERT INTO admin_users (id, username, full_name, role, password_hash, salt, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(id, username, dto.fullName.trim() || username, role, hash, salt, now, now);

    return {
      id,
      username,
      fullName: dto.fullName.trim() || username,
      role,
      isActive: true,
      lastLoginAt: null,
      createdAt: now
    };
  }

  public deleteAdminUser(targetId: string, callerUserId?: string): boolean {
    if (callerUserId && targetId === callerUserId) {
      throw new Error('You cannot delete your own currently active Super Admin account.');
    }
    const superAdmins = (this.db
      .prepare(`SELECT COUNT(*) as cnt FROM admin_users WHERE role = 'SUPER_ADMIN' AND is_active = 1 AND id != ?`)
      .get(targetId) as any)?.cnt || 0;
    const target = this.db.prepare('SELECT role FROM admin_users WHERE id = ?').get(targetId) as any;
    if (target?.role === 'SUPER_ADMIN' && superAdmins === 0) {
      throw new Error('At least one active SUPER_ADMIN account must remain on the Licensing Authority.');
    }
    this.db.prepare('UPDATE admin_sessions SET revoked = 1 WHERE user_id = ?').run(targetId);
    this.db.prepare('DELETE FROM admin_users WHERE id = ?').run(targetId);
    return true;
  }

  /**
   * Determines whether a static machine-to-machine API token is safe to honor.
   * Rejects the legacy hardcoded fallback token whenever running in production/VPS mode or once admin users exist!
   */
  public isStaticApiTokenPermitted(configuredToken: string): boolean {
    if (!configuredToken || configuredToken.length < 12) return false;
    if (configuredToken === INSECURE_LEGACY_DEFAULT_TOKEN) {
      const isVpsOrProd =
        process.env.NODE_ENV === 'production' ||
        process.env.BILLMATE_VPS_MODE === 'true' ||
        this.isInitialized();
      return !isVpsOrProd;
    }
    return true;
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }
}
