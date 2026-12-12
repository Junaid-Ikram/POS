export class LicensingError extends Error {
  public code: string;
  public details?: Record<string, unknown>;

  constructor(
    message: string,
    code: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'LicensingError';
    this.code = code;
    this.details = details;
  }
}

export class InvalidLicenseSignatureError extends LicensingError {
  constructor(details?: Record<string, unknown>) {
    super('The license signature is invalid or the license payload has been modified.', 'SIGNATURE_INVALID', details);
  }
}

export class LicenseExpiredError extends LicensingError {
  constructor(expiresAt: string) {
    super(`The license expired on ${expiresAt}.`, 'LICENSE_EXPIRED', { expiresAt });
  }
}

export class DeviceSeatLimitExceededError extends LicensingError {
  constructor(maxDevices: number, currentDevices: number) {
    super(`Device limit reached (${currentDevices}/${maxDevices}). Please deactivate an unused terminal in the portal.`, 'SEAT_LIMIT_EXCEEDED', { maxDevices, currentDevices });
  }
}

export class DeviceMismatchError extends LicensingError {
  constructor(boundDeviceId: string, currentDeviceId: string) {
    super('This license artifact is bound to a different physical terminal.', 'DEVICE_MISMATCH', { boundDeviceId, currentDeviceId });
  }
}

export class UnknownSigningKeyError extends LicensingError {
  constructor(kid: string) {
    super(`The signing key identifier "${kid}" is not recognized or trusted.`, 'UNKNOWN_KEY', { kid });
  }
}

export class ClockRollbackError extends LicensingError {
  constructor(lastTrustedTime: number, currentTime: number) {
    super('System clock rollback detected. Please correct system time.', 'CLOCK_ROLLBACK', { lastTrustedTime, currentTime });
  }
}
