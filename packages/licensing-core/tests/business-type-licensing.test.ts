import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
  LicenseAuthorityService,
  BUSINESS_TYPE_DEFINITIONS,
  resolveFeaturesForBusinessType,
  type BusinessType
} from '../src/index.ts';
import { EntitlementChecker } from '../../licensing-client/src/index.ts';
import { InMemoryAuthorityRepository } from '../src/database/in-memory-repository.ts';

describe('Business-Type-Based Feature Assignment & Auto Licensing', () => {
  it('should resolve correct features for each business vertical', () => {
    const verticals: BusinessType[] = ['restaurant', 'grocery', 'boutique', 'pharmacy', 'general_retail'];

    for (const v of verticals) {
      const features = resolveFeaturesForBusinessType(v);
      const def = BUSINESS_TYPE_DEFINITIONS[v];

      // Check core features are included
      assert.ok(features.includes('pos'), `Vertical ${v} missing core pos`);
      assert.ok(features.includes('inventory'), `Vertical ${v} missing core inventory`);
      assert.ok(features.includes('reports'), `Vertical ${v} missing core reports`);
      assert.ok(features.includes('customer_credit'), `Vertical ${v} missing core customer_credit`);
      assert.ok(features.includes('multi_counter'), `Vertical ${v} missing core multi_counter`);

      // Check vertical tag itself
      assert.ok(features.includes(v), `Vertical ${v} missing its macro tag`);

      // Check all 6 vertical-specific features are present
      assert.strictEqual(def.verticalFeatures.length, 6);
      for (const vf of def.verticalFeatures) {
        assert.ok(features.includes(vf.id), `Vertical ${v} missing specific feature ${vf.id}`);
      }
    }
  });

  it('should include optional enterprise add-ons when requested', () => {
    const features = resolveFeaturesForBusinessType('grocery', ['fbr_integration', 'multi_branch']);
    assert.ok(features.includes('fbr_integration'));
    assert.ok(features.includes('multi_branch'));
    assert.ok(features.includes('grocery:fast_barcode'));
  });

  it('should automatically assign features on license creation when features array is omitted', () => {
    const service = new LicenseAuthorityService('test_key_01', new InMemoryAuthorityRepository());

    const customer = service.createCustomer({
      name: 'Tariq Supermarket',
      email: 'tariq@example.com',
      phone: '+923001234567',
      city: 'Lahore'
    });

    const business = service.createBusiness({
      customerId: customer.id,
      name: 'Tariq Supermarket Gulberg',
      vertical: 'grocery'
    });

    // Create license without specifying features
    const { license, signedArtifact } = service.createLicense({
      customerId: customer.id,
      businessId: business.id,
      plan: 'professional',
      maxDevices: 3,
      maxBranches: 1,
      maxUsers: 5,
      expiresAt: new Date(Date.now() + 365 * 86400000).toISOString()
    });

    assert.ok(license.features.length >= 12);
    assert.ok(license.features.includes('grocery'));
    assert.ok(license.features.includes('grocery:fast_barcode'));
    assert.ok(license.features.includes('grocery:scale_weighing'));
    assert.ok(license.features.includes('pos'));

    // EntitlementChecker verification
    const checker = new EntitlementChecker(signedArtifact.payload);
    assert.strictEqual(checker.hasFeature('grocery'), true);
    assert.strictEqual(checker.hasFeature('grocery:fast_barcode'), true);
    assert.strictEqual(checker.hasFeature('pos'), true);
    // Restaurant feature should NOT be present
    assert.strictEqual(checker.hasFeature('restaurant:tables'), false);
  });
});
