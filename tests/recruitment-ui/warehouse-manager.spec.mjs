import { expect, test } from "@playwright/test";
import { warehouseManagerQuestions } from "../../src/components/recruitment/warehouseManagerQuestions.js";

const id = "5c2ce199-f699-4e7c-bf28-6fc1ff20bae3";
const warehouse = {
  id,
  title: "Warehouse Manager",
  location: "Fixture City, IN 47130",
  department: "Warehouse",
  employment_type: "Full-time",
  hours: "Fixture schedule",
  pay: "$78,000/year",
  is_active: true,
  description: "Official description fixture.",
};
const sales = { ...warehouse, id: "sales-fixture", title: "Sales Executive" };

async function mockDatabase(page, { landing = () => [warehouse], careers = [warehouse], submissions, visitorPages } = {}) {
  const queries = [];
  await page.route("**/rest/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/rpc/bump_visitor_count")) {
      visitorPages?.push(route.request().postDataJSON().page_key);
      return route.fulfill({ json: 42 });
    }
    if (submissions && url.pathname === "/rest/v1/candidate_applications") {
      expect(route.request().method()).toBe("POST");
      submissions.push(...route.request().postDataJSON());
      return route.fulfill({ status: 201, body: "" });
    }
    expect(route.request().method()).toBe("GET");
    expect(url.pathname).toBe("/rest/v1/job_postings");
    if (url.searchParams.has("id")) {
      queries.push(url.searchParams.get("id"));
      const rows = await landing();
      return rows === "error"
        ? route.fulfill({ status: 403, json: { message: "Fixture access error" } })
        : route.fulfill({ json: rows });
    }
    return route.fulfill({ json: url.searchParams.has("title") ? [sales] : careers });
  });
  return queries;
}

const campaign = {
  utm_source: "indeed",
  utm_medium: "paid",
  utm_campaign: "winter-leadership",
  utm_content: "variant A",
  utm_term: "warehouse operations",
};

for (const viewport of [{ width: 1440, height: 1000 }, { width: 375, height: 812 }]) {
  test(`renders and hands off to Careers at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const visitorPages = [];
    const queries = await mockDatabase(page, { visitorPages });
    await page.goto(`/warehouse-manager?${new URLSearchParams({ ...campaign, job: "wrong" })}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Have you built what we're building?");
    await expect(page.getByRole("contentinfo").getByText("42 visits")).toBeVisible();
    expect(visitorPages).toEqual(["warehouse_manager"]);
    for (const fact of [warehouse.pay, warehouse.location, warehouse.hours, warehouse.employment_type]) {
      await expect(page.getByText(fact, { exact: true })).toBeVisible();
    }
    expect(queries.length).toBeGreaterThan(0);
    expect(new Set(queries)).toEqual(new Set([`eq.${id}`]));
    await expect(page.locator("html")).toHaveJSProperty("scrollWidth", viewport.width);
    await expect(page.locator(".recruit-nav img")).toHaveJSProperty("complete", true);
    const description = page.locator("summary");
    await expect(page.getByText(warehouse.description)).toBeHidden();
    await description.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(warehouse.description)).toBeVisible();

    const hero = page.getByRole("link", { name: "Apply for this opportunity" });
    const closing = page.getByRole("link", { name: "Apply Now — Warehouse Manager" });
    for (const cta of [hero, closing]) {
      const url = new URL(await cta.getAttribute("href"), page.url());
      expect(url.pathname).toBe("/careers");
      expect(Object.fromEntries(url.searchParams)).toEqual({ job: id, ...campaign });
    }
    await (viewport.width > 600 ? hero : closing).click();
    await expect(page.getByRole("button", { name: "Change role" })).toBeVisible();
    await expect(page.locator("#candidate-form")).toContainText("Warehouse Manager");
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ job: id, ...campaign });
  });
}

test("gates loaded and missing positions, and uses the default campaign", async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let rows = pending;
  await mockDatabase(page, { landing: () => rows });
  await page.goto("/warehouse-manager");
  const apply = page.getByRole("link", { name: /apply/i });
  await expect(page.getByRole("status").first()).toHaveText("Checking position availability…");
  await expect(apply).toHaveCount(0);
  release([warehouse]);
  await expect(apply.first()).toHaveAttribute("href", /utm_campaign=orion_warehouse_manager/);

  for (const response of [[{ ...warehouse, is_active: false }], []]) {
    rows = response;
    await page.reload();
    await expect(page.getByRole("status").first()).toHaveText("This position is not currently accepting applications.");
    await expect(apply).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Explore other careers" }).first()).toHaveAttribute("href", "/careers");
  }
});

test("recovers from a lookup error", async ({ page }) => {
  let rows = "error";
  await mockDatabase(page, { landing: () => rows });
  await page.goto("/warehouse-manager");
  await expect(page.getByRole("status").first()).toContainText("We couldn't check position availability.");
  await expect(page.getByRole("link", { name: /apply/i })).toHaveCount(0);
  rows = [warehouse];
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByRole("link", { name: "Apply for this opportunity" })).toBeVisible();
});

test("a position that closes during handoff cannot fall through to a general application", async ({ page }) => {
  await mockDatabase(page, { careers: [] });
  await page.goto("/warehouse-manager");
  await page.getByRole("link", { name: "Apply for this opportunity" }).click();
  await expect(page.locator("#candidate-form")).toContainText("This position is not currently accepting applications.");
  await expect(page.locator("#candidate-form form")).toHaveCount(0);
  await page.getByRole("link", { name: "Browse open roles" }).click();
  await expect(page.locator("#candidate-form form")).toBeVisible();
});

test("existing Sales Executive route still links to its own Careers selection", async ({ page }) => {
  await mockDatabase(page, { careers: [sales, warehouse] });
  await page.goto("/sales-executive");
  const apply = page.getByRole("link", { name: /apply now/i }).first();
  await expect(apply).toHaveAttribute("href", /job=sales-fixture/);
  await apply.click();
  await expect(page.locator("#candidate-form")).toContainText("Sales Executive");
  await expect(page.getByRole("heading", { name: "Warehouse Manager screening questions" })).toHaveCount(0);
  await expect(page.getByLabel("Employee referral code (optional)")).toBeVisible();
});

test("Warehouse Manager submits ten screening answers and campaign attribution in one application", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 850 });
  const submissions = [];
  await mockDatabase(page, { submissions });
  await page.route("https://recruitment-test.supabase.co/functions/v1/send-candidate-confirmation",
    route => route.fulfill({ json: { success: true } }));
  await page.goto(`/warehouse-manager?${new URLSearchParams({ ...campaign, ref: "ORION-FIXTURE" })}`);
  await expect(page.getByText(/handheld scanning technology in March 2027/i)).toBeVisible();
  await page.getByRole("link", { name: "Apply for this opportunity" }).click();
  const form = page.locator("#candidate-form");
  await expect(form.getByText("Warehouse Manager", { exact: true })).toBeVisible();
  await expect(form.getByLabel("Employee referral code (optional)")).toHaveCount(0);
  await form.getByLabel(/First Name/).fill("Synthetic");
  await form.getByLabel(/Last Name/).fill("Applicant");
  await form.getByLabel(/Email/).fill("warehouse@example.test");
  await form.getByLabel(/Phone/).fill("2025550101");
  const submit = form.getByRole("button", { name: "Apply for Warehouse Manager" });
  await submit.click();
  expect(submissions).toHaveLength(0);

  await expect(form.getByRole("group", { name: "When a warehouse introduces a new system or process, how would you help the team learn and adopt the change?" })).toBeVisible();
  await expect(form.getByText(/Some experienced employees are resistant/)).toHaveCount(0);
  await expect(form.getByRole("group", { name: /Ownership sees the value in an investment/ })).toBeVisible();
  await expect(form.getByText(/postpone it for six months/)).toHaveCount(0);

  const answers = {};
  for (const question of warehouseManagerQuestions) {
    if (question.type === "written") {
      const answer = "I led scanner training and measured picking accuracy. Errors fell by 20 percent.";
      await form.getByRole("textbox", { name: question.prompt }).fill(answer);
      answers[question.id] = answer;
      continue;
    }
    const group = form.getByRole("group", { name: question.prompt, exact: true });
    if (question.type === "multiple_select") {
      const first = group.getByRole("checkbox").first();
      await first.check();
      await group.getByRole("checkbox", { name: "None of the above" }).check();
      await expect(first).not.toBeChecked();
      answers[question.id] = [question.exclusiveOptionId];
    } else if (question.type === "yes_no") {
      await group.getByRole("radio", { name: "No", exact: true }).check();
      answers[question.id] = false;
    } else {
      await group.getByRole("radio").first().check();
      answers[question.id] = question.options[0].id;
    }
  }
  expect(Object.keys(answers)).toHaveLength(10);
  await submit.click();
  await expect(form.getByRole("heading", { name: "Application Received" })).toBeVisible();
  await expect(form.getByRole("status")).toContainText("We received your application for Warehouse Manager");
  expect(submissions).toHaveLength(1);
  expect(submissions[0]).toMatchObject({
    position_id: id,
    position_title: warehouse.title,
    source: campaign.utm_source,
    utm_medium: campaign.utm_medium,
    utm_campaign: campaign.utm_campaign,
    utm_content: campaign.utm_content,
  });
  expect(submissions[0]).not.toHaveProperty("screening_version_id");
  expect(submissions[0]).not.toHaveProperty("employee_referral_code");
  expect(submissions[0].screening_answers).toEqual({ warehouse_manager_version: 2, answers });

  let recruiterEmail;
  await page.route("**/auth/v1/otp", async route => {
    recruiterEmail = route.request().postDataJSON().email;
    await route.fulfill({ json: {} });
  });
  await page.route("**/auth/v1/verify", route => route.fulfill({
    json: {
      access_token: "synthetic-access-token", refresh_token: "synthetic-refresh-token",
      token_type: "bearer", expires_in: 3600,
      user: { id: "synthetic-recruiter", email: recruiterEmail },
    },
  }));
  let recruiterReads = 0;
  let candidateStatus = "new";
  let failRefresh = false;
  await page.route("**/rest/v1/candidate_applications?*", async route => {
    expect(route.request().headers().authorization).toBe("Bearer synthetic-access-token");
    const columns = new URL(route.request().url()).searchParams.get("select").split(",");
    expect(columns).toContain("screening_answers");
    recruiterReads++;
    if (failRefresh) return route.fulfill({ status: 403, json: { message: "Synthetic refresh failure" } });
    const candidate = { ...submissions[0], status: candidateStatus, created_at: "2026-12-07T00:00:00Z" };
    await route.fulfill({ json: [candidate, {
      ...candidate, id: "historical-application", first_name: "Historical",
      screening_answers: { ...candidate.screening_answers, warehouse_manager_version: 1 },
    }] });
  });

  await page.clock.install();
  await page.goto("/ats");
  await expect(page.getByRole("heading", { name: "Administrator sign-in" })).toBeVisible();
  expect(recruiterReads).toBe(0);
  await page.getByRole("button", { name: "Send sign-in code" }).click();
  await page.getByLabel("Eight-digit verification code").fill("12345678");
  await page.getByRole("button", { name: "Verify code" }).click();
  await page.getByRole("button", { name: "Synthetic Applicant" }).click();
  const summary = page.getByRole("region", { name: "Warehouse Manager screening answers" });
  await expect(summary).toBeVisible();
  await expect(summary.locator("dt")).toHaveCount(10);
  await expect(summary.getByText(answers.transformation, { exact: true })).toBeVisible();
  await expect(summary.getByText(/When a warehouse introduces a new system or process/)).toBeVisible();
  await page.getByRole("button", { name: "Historical Applicant" }).click();
  await expect(summary.getByText(/Some experienced employees are resistant/)).toBeVisible();
  await expect(summary.getByText(/postpone it for six months/)).toBeVisible();
  await expect(page.getByText(/Last refreshed/)).toBeVisible();
  const breakdown = page.getByRole("region", { name: "Applications by role or source" });
  await expect(breakdown.getByRole("rowheader", { name: "Warehouse Manager" })).toBeVisible();
  await breakdown.getByLabel("Group by").selectOption("source");
  await expect(breakdown.getByRole("rowheader", { name: submissions[0].source, exact: true })).toBeVisible();

  candidateStatus = "interviewing";
  const readsBeforeAutoRefresh = recruiterReads;
  await page.clock.fastForward(30_000);
  await expect.poll(() => recruiterReads).toBeGreaterThan(readsBeforeAutoRefresh);
  await expect(page.getByRole("row", { name: /Synthetic Applicant/ }).locator("select")).toHaveValue("interviewing");

  failRefresh = true;
  await page.getByRole("button", { name: "Refresh now" }).click();
  await expect(page.getByRole("alert")).toContainText("Showing the last successful refresh");
  await expect(summary).toBeVisible();
});

test("Picker/Packer switches languages and opens the same application with attribution", async ({ page }) => {
  const picker = { ...warehouse, id: "1b0ec821-b9d0-431f-8489-cc7d2af09614", title: "Warehouse Picker/Packer",
    pay: "$16.00/hour (+$1.00/hr after 90 days)", hours: "M-F, 8:00 AM – 4:30 PM" };
  await mockDatabase(page, { landing: () => [picker], careers: [picker] });
  await page.setViewportSize({ width: 375, height: 820 });
  await page.goto("/warehouse-picker-packer?utm_source=flyer");
  await expect(page.getByRole("heading", { name: picker.title })).toBeVisible();
  await page.getByRole("button", { name: "Español" }).click();
  await expect(page.getByRole("heading", { name: "Tus responsabilidades" })).toBeVisible();
  await expect(page.getByText(/por hora, con un aumento/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Español" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Continuar a la solicitud" }).click();
  await expect(page).toHaveURL(/job=1b0ec821-b9d0-431f-8489-cc7d2af09614&.*utm_source=flyer/);
  await expect(page.getByRole("heading", { name: "Apply to Orion" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver la descripción en español" })).toBeVisible();
});

test("Picker/Packer application handoff stops when the job has closed", async ({ page }) => {
  await mockDatabase(page, { landing: () => [], careers: [] });
  await page.goto("/warehouse-picker-packer?lang=es");
  await expect(page.getByText("Por el momento, esta vacante no acepta solicitudes.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continuar a la solicitud" })).toHaveCount(0);
  await page.goto("/careers?job=1b0ec821-b9d0-431f-8489-cc7d2af09614");
  await expect(page.getByText("This position is not currently accepting applications.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Apply to Orion" })).toHaveCount(0);
});
