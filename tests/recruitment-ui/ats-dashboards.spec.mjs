import { expect, test } from "@playwright/test";

test("private ATS dashboards use the separate ATS backend and keep Careers accessible", async ({ page }) => {
  const calls = [];
  await page.route("https://ats-test.supabase.co/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/auth/v1/token") {
      return route.fulfill({ json: {
        access_token: "synthetic-ats-token", refresh_token: "synthetic-ats-refresh",
        token_type: "bearer", expires_in: 3600,
        user: { id: "synthetic-ats-admin", email: "desiree@orionwholesaleonline.com" },
      } });
    }
    const rpc = url.pathname.split("/").at(-1);
    calls.push(rpc);
    expect(route.request().headers().authorization).toBe("Bearer synthetic-ats-token");
    const results = {
      ats_admin_directory: { candidates: [], interviews: [], offers: [], employees: [] },
      ats_admin_requisitions: { requisitions: [], assignments: [] },
      ats_admin_referral_report: [],
      ats_admin_employment_report: [],
    };
    expect(results).toHaveProperty(rpc);
    return route.fulfill({ json: results[rpc] });
  });

  await page.goto("/ats");
  await page.getByRole("link", { name: "Leadership and ATS pipeline" }).click();
  await expect(page.getByRole("heading", { name: "Recruiter administrator sign-in" })).toBeVisible();
  expect(calls).toEqual([]);
  await page.getByLabel("Password", { exact: true }).fill("synthetic-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Talent acquisition review" })).toBeVisible();
  await expect.poll(() => calls.includes("ats_admin_employment_report")).toBe(true);
  await page.getByRole("button", { name: "Pipeline Dashboard" }).click();
  await expect(page.getByRole("heading", { name: "Recruiting pipeline" })).toBeVisible();
  await page.getByRole("link", { name: "Careers applications" }).click();
  await expect(page.getByRole("heading", { name: "Recruiting Dashboard" })).toBeVisible();
});
