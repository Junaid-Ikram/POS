import { z } from 'zod';

export const LicensePlanEnum = z.enum(['starter', 'standard', 'professional', 'enterprise']);
export const LicenseStatusEnum = z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED']);
export const BillingCycleEnum = z.enum(['MONTHLY', 'YEARLY', 'LIFETIME']);

export const DeviceBindingSchema = z.object({
  device_id: z.string().min(1),
  device_name: z.string().min(1),
  activated_at: z.string().datetime()
});

export const AirgapVerifierSlotSchema = z.object({
  d7: z.string().min(8),
  d14: z.string().min(8),
  d30: z.string().min(8)
});

export const LicensePayloadSchema = z.object({
  schema_version: z.number().int().positive(),
  license_id: z.string().min(1),
  license_key: z.string().min(1),
  product: z.literal('billmate'),
  customer_id: z.string().min(1),
  customer_name: z.string().optional(),
  business_id: z.string().min(1),
  business_name: z.string().optional(),
  city: z.string().optional(),
  plan: LicensePlanEnum,
  billing_cycle: BillingCycleEnum.optional(),
  status: LicenseStatusEnum,
  issued_at: z.string().datetime(),
  expires_at: z.string().datetime(),
  max_devices: z.number().int().positive(),
  max_branches: z.number().int().positive(),
  max_users: z.number().int().positive(),
  features: z.array(z.string()),
  offline_grace_days: z.number().int().nonnegative().default(30),
  device_binding: DeviceBindingSchema.optional(),
  airgap_verifiers: z.record(z.string(), AirgapVerifierSlotSchema).optional(),
  notes: z.string().optional()
});

export const LicenseHeaderSchema = z.object({
  alg: z.literal('Ed25519'),
  kid: z.string().min(1),
  typ: z.literal('BILLMATE-LICENSE-V1')
});

export const SignedLicenseArtifactSchema = z.object({
  header: LicenseHeaderSchema,
  payload: LicensePayloadSchema,
  signature: z.string().min(64)
});
