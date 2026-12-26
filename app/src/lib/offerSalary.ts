import type { JobPosting } from "@/types/recruitment";

export const defaultOfferCurrency = "INR";

function formatAmount(amount: number, currency: string) {
  // Some older postings use a currency name instead of a three-letter code.
  if (!/^[A-Z]{3}$/.test(currency)) return `${currency} ${amount.toLocaleString()}`;
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

// Offers store whole annual amounts. Only the grouping and label change.
export function formatSalary(amount: number, currency = defaultOfferCurrency) {
  const value = formatAmount(amount, currency);
  return currency === "INR" ? `${value} LPA` : value;
}

type SalaryBand = Pick<JobPosting, "salaryMin" | "salaryMax" | "salaryCurrency">;

export function formatSalaryBand({ salaryMin, salaryMax, salaryCurrency }: SalaryBand) {
  if (salaryMin == null || salaryMax == null || salaryMin > salaryMax) return null;
  const currency = salaryCurrency || defaultOfferCurrency;
  return `${formatAmount(salaryMin, currency)} – ${formatSalary(salaryMax, currency)}`;
}
