import { describe, it, expect } from "vitest";

describe("Payment & Escrow Financial Split Calculations", () => {
  const STANDARD_INSPECTION_PRICE = 7500;
  const STANDARD_AGENT_DISBURSE = 5010;
  const STANDARD_PLATFORM_FEE = 2490;

  it("should verify standard inspection payout and platform fee sums to total volume", () => {
    expect(STANDARD_AGENT_DISBURSE + STANDARD_PLATFORM_FEE).toBe(STANDARD_INSPECTION_PRICE);
  });

  it("should accurately compute disputed refund splits", () => {
    const refundToStudent = 5000;
    const platformRetention = 2500;

    expect(refundToStudent + platformRetention).toBe(STANDARD_INSPECTION_PRICE);
  });

  it("should calculate correlated net platform revenue across active and disputed records", () => {
    // Example dataset: 3 confirmed tours, 2 disputed partial refunds
    const confirmedCount = 3;
    const disputedCount = 2;

    const grossVolume = (confirmedCount + disputedCount) * STANDARD_INSPECTION_PRICE;
    expect(grossVolume).toBe(37500);

    const totalDisbursedToAgents = confirmedCount * STANDARD_AGENT_DISBURSE;
    expect(totalDisbursedToAgents).toBe(15030);

    const totalRefundedToStudents = disputedCount * 5000;
    expect(totalRefundedToStudents).toBe(10000);

    const platformFeeFromActive = confirmedCount * STANDARD_PLATFORM_FEE; // 3 * 2490 = 7470
    const platformFeeFromRetention = disputedCount * 2500; // 2 * 2500 = 5000
    const netPlatformRevenue = platformFeeFromActive + platformFeeFromRetention;

    expect(netPlatformRevenue).toBe(12470);
    expect(totalDisbursedToAgents + totalRefundedToStudents + netPlatformRevenue).toBe(grossVolume);
  });

  it("should verify ambassador commission standard rate is ₦1,000", () => {
    const AMBASSADOR_COMMISSION_RATE = 1000;
    const referralCount = 1;
    const expectedEarnings = referralCount * AMBASSADOR_COMMISSION_RATE;

    expect(expectedEarnings).toBe(1000);
  });
});
