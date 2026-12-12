import * as crypto from 'node:crypto';
import type * as http from 'node:http';
import type { AdminAuthManager, AuthorityAdminRole } from './admin-auth-manager.ts';

export interface AdminAuthResult {
  isAuthenticated: boolean;
  actor: string;
  userId?: string;
  role: AuthorityAdminRole;
  authMode?: 'SESSION' | 'API_KEY';
  errorMessage?: string;
}

/**
 * Validates administrative credentials via signed expiring Admin Session Token (bmtsess_...)
 * OR an explicitly configured non-default server API key (for automated tests & CI automation).
 * Never accepts the legacy fallback token in production/VPS mode or after admin account initialization.
 */
export function authenticateAdminRequest(
  req: http.IncomingMessage,
  expectedApiSecret: string = '',
  authManager?: AdminAuthManager
): AdminAuthResult {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      isAuthenticated: false,
      actor: 'ANONYMOUS',
      role: 'AUDITOR',
      errorMessage: 'Authentication required. Please sign in to the Licensing Authority Portal.'
    };
  }

  const providedToken = authHeader.slice(7).trim();
  if (!providedToken) {
    return {
      isAuthenticated: false,
      actor: 'ANONYMOUS',
      role: 'AUDITOR',
      errorMessage: 'Empty Authorization Bearer token.'
    };
  }

  // 1. Check expiring HMAC-signed Admin Portal session token
  if (authManager && providedToken.startsWith('bmtsess_')) {
    const session = authManager.verifySessionToken(providedToken);
    if (session) {
      return {
        isAuthenticated: true,
        actor: `${session.username} (${session.role})`,
        userId: session.userId,
        role: session.role,
        authMode: 'SESSION'
      };
    }
    return {
      isAuthenticated: false,
      actor: 'EXPIRED_SESSION',
      role: 'AUDITOR',
      errorMessage: 'Administrator session has expired or been signed out. Please sign in again.'
    };
  }

  // 2. Check explicit machine-to-machine API key (only if permitted & non-default in production/initialized state)
  const allowStatic = authManager
    ? authManager.isStaticApiTokenPermitted(expectedApiSecret)
    : Boolean(expectedApiSecret && expectedApiSecret !== 'bmt_admin_secret_token_2026');

  if (allowStatic && expectedApiSecret) {
    const providedBuffer = Buffer.from(providedToken, 'utf-8');
    const expectedBuffer = Buffer.from(expectedApiSecret, 'utf-8');

    if (
      providedBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      return {
        isAuthenticated: true,
        actor: 'API_SUPER_ADMIN',
        role: 'SUPER_ADMIN',
        authMode: 'API_KEY'
      };
    }
  }

  return {
    isAuthenticated: false,
    actor: 'UNAUTHENTICATED',
    role: 'AUDITOR',
    errorMessage: 'Invalid administrator credentials.'
  };
}
