import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { PRODUCT_CATALOG } from '../convex/config/productCatalog.ts';
import { hasTabFocus } from '../shared/tab-focus-access.ts';
import { hasTravelRiskAssessment } from '../shared/travel-risk-access.ts';
import { isEntitlementActive } from '../src/services/entitlements.ts';
import {
  resolveAvailableExportFormats,
  resolveExportGate,
  resolveTabCap,
  type ExportGateInputs,
} from '../src/services/gates/export-resolver.ts';
import { SELF_HOST_PLAN, isSelfHostPlanActive, resolveSelfHostPlan } from '../src/services/selfhost-plan.ts';

const PLAN = 'pro_business_annual';

/** What gates/export.ts hands the resolver on a self-host plan build. */
function gateInputs(features: ExportGateInputs['features']): ExportGateInputs {
  return {
    gateActive: true,
    desktopKeyPresent: false,
    authPending: false,
    signedIn: true,
    features,
    billingState: 'active',
  };
}

describe('self-host plan', () => {
  it('is off unless the build names a plan', () => {
    assert.equal(SELF_HOST_PLAN, null);
    assert.equal(isSelfHostPlanActive(), false);
    assert.equal(resolveSelfHostPlan(undefined), null);
    assert.equal(resolveSelfHostPlan('  '), null);
  });

  it('ignores a plan key the catalog does not hold', (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    assert.equal(resolveSelfHostPlan('pro_busines'), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  it("serves the catalog's own feature set for the plan, as an active entitlement", () => {
    const state = resolveSelfHostPlan(` ${PLAN} `);
    assert.ok(state);
    assert.equal(state.planKey, PLAN);
    assert.equal(state.features, PRODUCT_CATALOG[PLAN]!.features);
    const now = Date.now();
    assert.equal(isEntitlementActive(state, now), true);
    assert.ok(Number.isFinite(new Date(state.validUntil).getTime()), 'validUntil formats as a date');
    assert.equal(hasTabFocus(state, now), true);
    assert.equal(hasTravelRiskAssessment(state, now), true);
  });

  it('unlocks the Pro Business export formats and dashboard allowance', () => {
    const { features } = resolveSelfHostPlan(PLAN)!;
    const inputs = gateInputs(features);
    assert.deepEqual(resolveExportGate(inputs), { locked: false, pendingActivation: false });
    assert.deepEqual(resolveAvailableExportFormats(inputs), ['csv', 'json', 'pdf']);
    assert.equal(resolveTabCap(inputs, 24).allowed, true);
    assert.deepEqual(resolveTabCap(inputs, 25), { allowed: false, cap: 25, reason: 'free_tier' });
  });
});
