// Shared newsletter constants used by the public page and the admin dashboard.

export const NEW_HIRE_DEPARTMENTS = [
  "Sales",
  "Warehouse",
  "Taylor Customs",
  "Corporate & Administrative",
];

// Platforms a review can come from — customer/business review sites plus
// employer review sites (relevant to the referral/careers push).
export const REVIEW_SOURCES = [
  "Google",
  "Yelp",
  "Facebook",
  "Better Business Bureau",
  "Trustpilot",
  "ResellerRatings",
  "GunBroker",
  "Cabela's",
  "Indeed",
  "Glassdoor",
  "Comparably",
  "LinkedIn",
  "Website",
  "Email",
];

export function newsletterSnapshot(content) {
  try {
    const snapshot = JSON.parse(content);
    return snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot : {};
  } catch {
    return {};
  }
}

export function orderNewsletterUpdates(updates, order, { includeUnlisted = true } = {}) {
  const remaining = new Map(updates.map((update) => [String(update.id), update]));
  const ordered = [];
  for (const id of order) {
    const key = String(id);
    if (remaining.has(key)) {
      ordered.push(remaining.get(key));
      remaining.delete(key);
    }
  }
  return includeUnlisted ? [...ordered, ...remaining.values()] : ordered;
}

export function groupNewsletterHires(hires) {
  const groups = new Map(NEW_HIRE_DEPARTMENTS.map((department) => [department, []]));
  for (const hire of hires) {
    const department = hire.department || "New team members";
    if (!groups.has(department)) groups.set(department, []);
    groups.get(department).push(hire);
  }
  return [...groups].filter(([, people]) => people.length > 0);
}
