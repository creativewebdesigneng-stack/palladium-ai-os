import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../../../supabase/migrations/20261216153000_reconcile_paid_plan_catalogue.sql", import.meta.url),
  "utf8",
);

describe("paid plan catalogue database reconciliation", () => {
  it("adds the yearly lookup-key column idempotently for older deployments", () => {
    expect(migration).toContain("add column if not exists stripe_price_id_yearly text");
  });

  it("deactivates legacy Explorer and aligns monthly plan prices with the server catalogue", () => {
    expect(migration).toMatch(/set[\s\S]*?is_active = false[\s\S]*?where code = 'explorer'/);
    expect(migration).toContain("price_pence = 15000");
    expect(migration).toContain("price_pence = 150000");
    expect(migration).toContain("price_pence = 350000");
    expect(migration).toContain("is_active = true");
  });

  it("stores only the approved monthly and yearly lookup keys", () => {
    for (const key of [
      "builder_monthly_150_gbp",
      "builder_yearly_1530_gbp",
      "business_monthly_1500_gbp",
      "business_yearly_15300_gbp",
      "enterprise_monthly_3500_gbp",
      "enterprise_yearly_35700_gbp",
    ]) expect(migration).toContain(key);
  });
});
