import * as crypto from 'node:crypto';
import * as os from 'node:os';
import type { DeviceIdentity } from '../types.ts';

/**
 * Generates a stable, resilient installation identity for Desktop POS.
 */
export function computeHardwareProfileHash(): string {
  const cpus = os.cpus();
  const cpuModel = cpus.length > 0 ? cpus[0].model : 'standard_cpu';
  const totalMemGb = Math.round(os.totalmem() / (1024 * 1024 * 1024));

  const profileString = [
    os.platform(),
    os.arch(),
    cpuModel,
    `${totalMemGb}GB`,
    os.hostname()
  ].join('|');

  return crypto
    .createHash('sha256')
    .update(profileString)
    .digest('hex');
}

export function generateDeviceIdentity(persistedDeviceId?: string): DeviceIdentity {
  const stableProfileHash = computeHardwareProfileHash();
  const deterministicHardwareId = `dev_${stableProfileHash.slice(0, 16)}`;
  const deviceId = persistedDeviceId || deterministicHardwareId;

  return {
    deviceId,
    stableProfileHash,
    platform: os.platform(),
    hostname: os.hostname(),
    osRelease: os.release()
  };
}
