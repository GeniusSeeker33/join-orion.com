import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { groupNewsletterHires, newsletterSnapshot, orderNewsletterUpdates } from "../src/lib/newsletter.js";
import { buildNewsletterEmailHTML, buildNewsletterEmailText, buildNewsletterReferralHTML, buildNewsletterReferralText } from "../src/lib/newsletterEmail.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("newsletter restores update order and renders real roster fields in email", () => {
  const updates = [{ id: id(1), title: "First" }, { id: id(2), title: "Second" }, { id: id(3), title: "Third" }];
  const { updateIds } = newsletterSnapshot(JSON.stringify({ updateIds: [id(2), id(9), id(1), id(2)] }));
  assert.deepEqual(orderNewsletterUpdates(updates, updateIds), [updates[1], updates[0], updates[2]]);
  assert.deepEqual(orderNewsletterUpdates(updates, updateIds, { includeUnlisted: false }), [updates[1], updates[0]]);
  assert.deepEqual(newsletterSnapshot("invalid JSON"), {});
  assert.deepEqual(newsletterSnapshot("null"), {});

  const newHires = [{ name: "Test & Person", department: "Operations", title: "Coordinator", start_date: "2026-10-05" },
    { name: "Another Person", department: null }];
  assert.deepEqual(groupNewsletterHires(newHires).map(([department]) => department), ["Operations", "New team members"]);
  const html = buildNewsletterEmailHTML({ updates: orderNewsletterUpdates(updates, updateIds), newHires });
  assert.ok(html.indexOf("Second") < html.indexOf("First"));
  assert.match(html, /Test &amp; Person.*Coordinator/s);
  assert.doesNotMatch(html, /href="[^"]*\/newsletter/);
  assert.match(buildNewsletterEmailText({ newHires }), /Operations · Coordinator · 2026-10-05/);
});

test("newsletter email and Outlook footer share the safe referral copy and working careers destination", () => {
  const legacyFields = { referralRewards: [{ total: "LEGACY_COMPENSATION" }] };
  const html = buildNewsletterEmailHTML(legacyFields);
  const plain = buildNewsletterEmailText(legacyFields);
  for (const output of [html, plain]) {
    assert.match(output, /GROW THE TEAM/);
    assert.match(output, /Great People Know Great People\./);
    assert.match(output, /Refer\. Connect\. Get Rewarded\./);
    assert.match(output, /Together, we build Orion\./);
  }
  for (const output of [html, plain, buildNewsletterReferralHTML(), buildNewsletterReferralText()]) {
    assert.match(output, /Contact Recruiting for referral bonus details and eligibility requirements\./);
    assert.doesNotMatch(output, /\$\s*\d|LEGACY_COMPENSATION|pending confirmation|external referrer|employee-referrals|\.com\/referrals/i);
  }
  for (const output of [html, buildNewsletterReferralHTML()]) {
    assert.deepEqual([...output.matchAll(/href="([^"]+)"/g)].map((match) => match[1]), ["https://join-orion.com/careers"]);
    assert.match(output, /<a [^>]*>View Open Positions<\/a>/);
  }
  for (const output of [plain, buildNewsletterReferralText()]) {
    assert.match(output, /View Open Positions: https:\/\/join-orion\.com\/careers/);
  }
});

test("newsletter SQL preserves imported rows and enforces ATS authorization and draft revisions", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as
      $$ select (auth.jwt() ->> 'sub')::uuid $$;
    create schema ats_dev;
    create table ats_dev.memberships(user_id uuid, role text, is_active boolean);
    create table ats_dev.employee_roster_evidence(employee_id text, candidate_id uuid, match_status text, roster_status text);
    create table ats_dev.workforce_snapshot(employee_id text, employee_name text, snapshot_date date, department text,
      operational_role text, payroll_title text, candidate_id uuid, match_status text);
    create table ats_dev.employment(id uuid default gen_random_uuid(), candidate_id uuid, employment_status text,
      start_date date, termination_date date, created_at timestamptz default now());
  `);
  await db.exec(await readFile(new URL("../supabase/migrations/20261201155747_orion_insider_newsletter.sql", import.meta.url), "utf8"));
  await db.query("insert into ats_dev.memberships values ($1,'recruiter_admin',true),($2,'recruiter_admin',false),($3,'viewer',true)", [id(1), id(2), id(3)]);
  await db.query(`
    insert into ats_dev.workforce_snapshot values
      ('101','Verified Employee',current_date,'Operations','Coordinator','Payroll title',$1,'unreviewed'),
      ('102','Scheduled Employee',current_date,'Sales',null,null,$2,'verified'),
      ('103','Departed Employee',current_date,'Sales',null,null,null,'unreviewed'),
      ('104','Unmatched Employee',current_date,null,null,'Associate',$1,'unreviewed');
    `, [id(11), id(12)]);
  await db.query("insert into ats_dev.employee_roster_evidence values ('101',$1,'verified','Still Here'),('103',null,'unreviewed','Terminated')", [id(11)]);
  await db.query("insert into ats_dev.employment(candidate_id,employment_status,start_date) values ($1,'active','2026-10-01'),($2,'not_started','2026-10-02')", [id(11), id(12)]);

  const content = '{ "updateIds": ["second", "first"], "newHires": [] }';
  const fixture = [
    { id: id(10), issue_name: "Imported issue", created_at: "2026-10-10T11:02:03.123456Z", generated_content: content },
  ];
  const importIssue = (rows) => db.query(
    "insert into newsletter_issues select * from jsonb_populate_recordset(null::newsletter_issues, $1) on conflict (id) do nothing",
    [JSON.stringify(rows)],
  );
  await importIssue(fixture);
  await importIssue([{ ...fixture[0], generated_content: "{}" }]);
  const asUser = async (user, anonymous = false) => {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, is_anonymous: anonymous })]);
    await db.exec(user ? "set role authenticated" : "set role anon");
  };

  const restricted = ["reviews", "shoutouts", "updates", "issues", "jokes", "draft"];
  await asUser(null);
  for (const suffix of restricted) {
    await assert.rejects(db.query(`select * from newsletter_${suffix}`), /permission denied/);
  }
  for (const [user, anonymous] of [[id(99), false], [id(2), false], [id(3), false], [id(1), true]]) {
    await asUser(user, anonymous);
    for (const suffix of restricted) {
      assert.deepEqual((await db.query(`select * from newsletter_${suffix}`)).rows, []);
    }
    await assert.rejects(db.query("insert into newsletter_draft(id,data) values ('current','{}')"), /row-level security/);
    await assert.rejects(db.query("select * from ats_admin_newsletter_workforce()"), /Not authorized/);
  }

  await asUser(id(1));
  const historical = (await db.query("select id, generated_content, created_at::text from newsletter_issues")).rows;
  assert.deepEqual(historical, [{ id: id(10), generated_content: content, created_at: "2026-10-10 11:02:03.123456+00" }]);
  const roster = (await db.query("select employee_id, department, job_title, actual_start_date::text from ats_admin_newsletter_workforce() order by employee_id")).rows;
  assert.deepEqual(roster, [
    { employee_id: "101", department: "Operations", job_title: "Coordinator", actual_start_date: "2026-10-01" },
    { employee_id: "104", department: null, job_title: "Associate", actual_start_date: null },
  ]);

  const { rows: [draft] } = await db.query(
    "insert into newsletter_draft(id,data) values ('current',$1) returning updated_at::text",
    [JSON.stringify({ updateOrder: [id(22), id(21)], joke: "Draft joke" })],
  );
  assert.deepEqual((await db.query("select data from newsletter_draft")).rows[0].data.updateOrder, [id(22), id(21)]);
  const issue = { issue_name: "New issue", issue_date: "2026-11-01", generated_content: content };
  const publish = (revision) => db.query("select ats_admin_publish_newsletter($1,null,$2)", [JSON.stringify(issue), revision]);
  await assert.rejects(publish("2020-01-01"), /draft changed/);
  assert.equal((await db.query("select * from newsletter_draft")).rows.length, 1);
  await publish(draft.updated_at);
  assert.deepEqual((await db.query("select * from newsletter_draft")).rows, []);
  assert.equal((await db.query("select generated_content from newsletter_issues where issue_name='New issue'")).rows[0].generated_content, content);
});
