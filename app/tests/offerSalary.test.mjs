import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultOfferCurrency, formatSalary, formatSalaryBand } from "../src/lib/offerSalary.ts";

test("offers show the full annual amount with Indian grouping", () => {
  assert.equal(defaultOfferCurrency, "INR");
  assert.equal(formatSalary(1000000), "₹10,00,000 LPA");
  assert.equal(formatSalary(1250000, "INR"), "₹12,50,000 LPA");
  assert.equal(formatSalary(10000000), "₹1,00,00,000 LPA");
  assert.equal(formatSalary(0), "₹0 LPA");
});

test("a saved foreign currency is never relabelled as rupees", () => {
  assert.equal(formatSalary(1000000, "USD"), new Intl.NumberFormat(undefined, {
    style: "currency", currency: "USD", maximumFractionDigits: 0,
  }).format(1000000));
});

test("job salary bands appear only for complete, ordered ranges", () => {
  assert.equal(formatSalaryBand({}), null);
  assert.equal(formatSalaryBand({ salaryMin: 800000 }), null);
  assert.equal(formatSalaryBand({ salaryMax: 1000000 }), null);
  assert.equal(formatSalaryBand({ salaryMin: 1200000, salaryMax: 1000000 }), null);
  assert.equal(formatSalaryBand({ salaryMin: 800000, salaryMax: 1400000 }), "₹8,00,000 – ₹14,00,000 LPA");
  assert.equal(formatSalaryBand({ salaryMin: 0, salaryMax: 0 }), "₹0 – ₹0 LPA");
});
