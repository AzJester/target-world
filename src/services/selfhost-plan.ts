/**
 * Operator-configured plan for a self-hosted build.
 *
 * A self-hosted instance runs without Clerk or Convex, so no visitor can ever
 * hold an account or an entitlement row, and every plan-gated surface would
 * stay locked. Building with `VITE_SELFHOST_PLAN=<catalog plan key>` gives the
 * whole instance that plan instead: the entitlement service starts from the
 * plan's feature set, read from the same catalog the hosted service sells
 * from, and treats it as verified.
 *
 * Unset (the default) this module resolves to `null` and nothing changes.
 *
 * The server half lives in the sidecar (`SELFHOST_OPERATOR_KEY` in
 * src-tauri/sidecar/local-api-server.mjs), which serves the instance's own
 * requests as its operator. Nothing here talks to worldmonitor.app.
 */
import { PRODUCT_CATALOG } from '../../convex/config/productCatalog';
import type { EntitlementState } from './entitlements';

/** No renewal exists to expire. Kept inside the valid `Date` range. */
const SELF_HOST_PLAN_VALID_UNTIL = Date.UTC(2099, 11, 31);

export function resolveSelfHostPlan(planKey: string | undefined): EntitlementState | null {
  const key = planKey?.trim();
  if (!key) return null;
  const entry = PRODUCT_CATALOG[key];
  if (!entry) {
    console.warn(`[selfhost-plan] Unknown plan key "${key}"; no self-host plan applied`);
    return null;
  }
  return { planKey: key, features: entry.features, validUntil: SELF_HOST_PLAN_VALID_UNTIL };
}

export const SELF_HOST_PLAN: EntitlementState | null = resolveSelfHostPlan(
  typeof import.meta.env !== 'undefined' ? import.meta.env.VITE_SELFHOST_PLAN : undefined,
);

/** True when this build serves every visitor as the operator's plan. */
export function isSelfHostPlanActive(): boolean {
  return SELF_HOST_PLAN !== null;
}
