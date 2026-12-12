import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { GenericAsciiScaleParser } from '../src/scale/parsers/generic-ascii-parser.ts';
import { CasScaleParser } from '../src/scale/parsers/cas-parser.ts';
import { ToledoScaleParser } from '../src/scale/parsers/toledo-parser.ts';
import { ScaleService } from '../src/scale/scale-service.ts';
import { ScaleProtocol } from '../src/scale/scale-interface.ts';

describe('Hardware: Weighing Scale Serial Stream Parsers (TSK-404)', () => {
  it('should parse Generic ASCII streaming strings accurately', () => {
    const parser = new GenericAsciiScaleParser();

    const r1 = parser.parse('ST,GS,+  1.250kg\r\n');
    assert.ok(r1);
    assert.strictEqual(r1.weightKg, 1.25);
    assert.strictEqual(r1.isStable, true);

    const r2 = parser.parse('US,+  0.750kg\r\n');
    assert.ok(r2);
    assert.strictEqual(r2.weightKg, 0.75);
    assert.strictEqual(r2.isStable, false);

    const r3 = parser.parse('500 g');
    assert.ok(r3);
    assert.strictEqual(r3.weightKg, 0.5);
  });

  it('should parse CAS POS scale protocol strings', () => {
    const parser = new CasScaleParser();

    const r1 = parser.parse('ST,GS,  2.450 kg\r\n');
    assert.ok(r1);
    assert.strictEqual(r1.weightKg, 2.45);
    assert.strictEqual(r1.isStable, true);

    const r2 = parser.parse('US,GS,  1.100 kg\r\n');
    assert.ok(r2);
    assert.strictEqual(r2.weightKg, 1.1);
    assert.strictEqual(r2.isStable, false);
  });

  it('should parse Toledo 8217 protocol strings', () => {
    const parser = new ToledoScaleParser();

    const r1 = parser.parse('S   3.125 kg\r\n');
    assert.ok(r1);
    assert.strictEqual(r1.weightKg, 3.125);
    assert.strictEqual(r1.isStable, true);

    const r2 = parser.parse('D   1.000 kg\r\n');
    assert.ok(r2);
    assert.strictEqual(r2.weightKg, 1.0);
    assert.strictEqual(r2.isStable, false);
  });

  it('should notify listeners and detect stable weight threshold in ScaleService', () => {
    const scale = new ScaleService(ScaleProtocol.GENERIC_ASCII);
    let lastWeight = 0;
    let stableEventFired = false;

    scale.onWeightUpdate((r) => {
      lastWeight = r.weightKg;
    });

    scale.onStableWeight((w) => {
      stableEventFired = true;
    });

    scale.handleRawData('ST,GS,+  1.500kg\r\n');
    assert.strictEqual(lastWeight, 1.5);

    // Second identical stable reading triggers stable notification
    scale.handleRawData('ST,GS,+  1.500kg\r\n');
    assert.strictEqual(stableEventFired, true);
  });
});
