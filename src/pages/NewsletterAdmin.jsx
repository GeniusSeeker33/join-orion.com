import { useEffect, useMemo, useRef, useState } from "react";
import "./newsletterPrint.css";
import { toBlob } from "html-to-image";
import { marketingDevClient as supabase } from "../lib/marketingDevClient";

import NewsletterContent from "../components/NewsletterContent";
import { NEW_HIRE_DEPARTMENTS, REVIEW_SOURCES, orderNewsletterUpdates, newsletterSnapshot } from "../lib/newsletter";
import {
  buildNewsletterEmailHTML,
  buildNewsletterEmailText,
  buildNewsletterReferralHTML,
  buildNewsletterReferralText,
} from "../lib/newsletterEmail";
import { NEWSLETTER_REFERRAL as referral } from "../lib/newsletterReferral";


async function renderNewsletterImage(node, options) {
  const blob = await toBlob(node, {
    pixelRatio: 2,
    backgroundColor: "#ffffff",
    cacheBust: true,
    ...options,
  });
  if (!blob) throw new Error("Render produced no image");
  return blob;
}

function downloadNewsletterImage(blob, issueName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${issueName || "orion-insider"}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function writeRichClipboard(html, text) {
  return navigator.clipboard.write([
    new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([text], { type: "text/plain" }),
    }),
  ]);
}

// Fallback jokes used only if the newsletter_jokes table can't be reached.
const FALLBACK_JOKES = [
  "My pipeline is like my gym membership: technically active, full of good intentions, and somehow it never converts.",
  "Quota is the only houseguest that shows up on the 1st, judges everything you did last month, and never brings wine.",
  "A prospect told me he'd 'circle back.' That was 2019. I assume he's still orbiting.",
  "The fastest way to close a deal is a discount. The fastest way to end a career is explaining that discount to finance.",
  "Cold calling is just texting your ex, except the rejection is faster and you get to log it in a spreadsheet.",
  "Our forecast and a fortune cookie have a lot in common: vague, oddly confident, and best taken with a grain of salt.",
  "My manager asked where I see myself in five years. Honestly? This same call, still on hold with procurement.",
  "Wholesale is just retail for people who prefer to buy their problems in bulk.",
];

const SECTIONS = [
  { key: "setup", label: "Issue Setup" },
  { key: "review", label: "Add Review" },
  { key: "shoutout", label: "Add Shout-Out" },
  { key: "update", label: "Add Company Update" },
  { key: "hires", label: "New Hires" },
  { key: "celebrations", label: "Celebrations" },
];

const todayISO = () => new Date().toISOString().slice(0, 10);

// Recover a legacy browser draft only when the database confirms there is no shared draft.
const DRAFT_KEY = "orion_newsletter_dev_draft";

function readDraft() {
  try {
    return newsletterSnapshot(localStorage.getItem(DRAFT_KEY));
  } catch {
    return {};
  }
}

const DRAFT_ROW_ID = "current";

async function persistDraft(draft, revision) {
  const table = supabase.from("newsletter_draft");
  const updated_at = new Date(Math.max(Date.now(), revision ? Date.parse(revision) + 1 : 0)).toISOString();
  const result = revision
    ? await table.update({ data: draft, updated_at })
      .eq("id", DRAFT_ROW_ID).eq("updated_at", revision).select("updated_at").maybeSingle()
    : await table.insert({ id: DRAFT_ROW_ID, data: draft, updated_at })
      .select("updated_at").single();
  if (result.error) throw result.error;
  if (!result.data) throw new Error("The shared draft changed. Reload to recover the latest copy.");
  return result.data.updated_at;
}

// Load an image file, scale it down so its longest side is at most maxPx, and
// return a compressed JPEG data URL. Keeps the stored string small enough to
// live in a text column and render inline everywhere the newsletter shows.
function downscaleImage(file, maxPx, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("decode failed"));
      img.onload = () => {
        const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        // Fill white first so transparent PNGs don't turn black as JPEG.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const inputCls =
  "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none";
const labelCls = "block text-sm font-semibold text-slate-700 mb-1";
const btnPrimary =
  "rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50";
const btnGhost =
  "rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50";

export default function NewsletterAdmin({ session }) {
  const [employees, setEmployees] = useState([]);
  const [rosterError, setRosterError] = useState(false);
  const departmentOptions = [...new Set([...NEW_HIRE_DEPARTMENTS, ...employees.map((employee) => employee.department).filter(Boolean)])];

  const [activeSection, setActiveSection] = useState("setup");
  const [status, setStatus] = useState("");
  const [statusIsError, setStatusIsError] = useState(false);
  // The live preview DOM node, captured to a PNG by "Copy as Image".
  const previewRef = useRef(null);

  // Content pool (pulled from Supabase)
  const [reviews, setReviews] = useState([]);
  const [shoutouts, setShoutouts] = useState([]);
  const [updates, setUpdates] = useState([]);
  // The order belongs to the current issue, not the update's publication date.
  const [updateOrder, setUpdateOrder] = useState([]);
  const draggedUpdateId = useRef(null);

  // Issue setup — seeded from the saved draft (if any) so a refresh doesn't
  // wipe in-progress work.
  const [issueName, setIssueName] = useState(
    () => `Orion Insider — ${todayISO()}`
  );
  const [issueDate, setIssueDate] = useState(
    todayISO
  );
  const [joke, setJoke] = useState(FALLBACK_JOKES[0]);

  // Joke pool from newsletter_jokes (least-used first); jokeId tracks the
  // selected joke so we can bump its usage stats when the issue is generated.
  const [jokes, setJokes] = useState([]);
  const [jokeId, setJokeId] = useState(null);

  // New hires, birthdays and anniversaries for this issue. Seeded from the
  // saved draft so they persist across refreshes until the issue is generated.
  const [newHires, setNewHires] = useState([]);
  const [birthdays, setBirthdays] = useState([]);
  const [anniversaries, setAnniversaries] = useState([]);

  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftStatus, setDraftStatus] = useState("");
  const [poolStatus, setPoolStatus] = useState("loading");
  const [generating, setGenerating] = useState(false);
  const revision = useRef(null);
  const savedDraft = useRef(null);
  const saveQueue = useRef(Promise.resolve());

  useEffect(() => {
    let live = true;
    loadPool();
    supabase.rpc("ats_admin_newsletter_workforce").then(({ data, error }) => {
      if (!live) return;
      setRosterError(Boolean(error));
      if (!error) setEmployees(data ?? []);
    });
    async function hydrateDraft() {
      const [draftResult, jokeResult] = await Promise.all([
        supabase.from("newsletter_draft").select("data, updated_at").eq("id", DRAFT_ROW_ID).maybeSingle(),
        supabase.from("newsletter_jokes").select("*").eq("active", true)
          .order("used_count").order("id"),
      ]);
      if (!live) return;
      if (draftResult.error) {
        setDraftStatus("Draft could not be loaded. Reload to try again.");
        return;
      }

      const row = draftResult.data;
      const draft = row?.data ?? readDraft();
      const pool = jokeResult.data ?? [];
      const state = {
        issueName: typeof draft.issueName === "string" ? draft.issueName : `Orion Insider — ${todayISO()}`,
        issueDate: typeof draft.issueDate === "string" ? draft.issueDate : todayISO(),
        newHires: Array.isArray(draft.newHires) ? draft.newHires : [],
        birthdays: Array.isArray(draft.birthdays) ? draft.birthdays : [],
        anniversaries: Array.isArray(draft.anniversaries) ? draft.anniversaries : [],
        updateOrder: Array.isArray(draft.updateOrder) ? draft.updateOrder : [],
        joke: draft.joke ?? pool[0]?.joke_text ?? FALLBACK_JOKES[0],
        jokeId: draft.joke != null ? draft.jokeId ?? null : pool[0]?.id ?? null,
      };
      revision.current = row?.updated_at ?? null;
      savedDraft.current = JSON.stringify(state);
      setIssueName(state.issueName);
      setIssueDate(state.issueDate);
      setNewHires(state.newHires);
      setBirthdays(state.birthdays);
      setAnniversaries(state.anniversaries);
      setUpdateOrder(state.updateOrder);
      setJokes(pool);
      setJoke(state.joke);
      setJokeId(state.jokeId);
      setDraftLoaded(true);
    }
    hydrateDraft();
    return () => { live = false; };
  }, []);

  const draft = useMemo(() => ({
    issueName, issueDate, newHires, birthdays, anniversaries, updateOrder, joke, jokeId,
  }), [issueName, issueDate, newHires, birthdays, anniversaries, updateOrder, joke, jokeId]);

  function queueDraftSave(next, requireRow = false) {
    const serialized = JSON.stringify(next);
    const write = saveQueue.current.catch(() => {}).then(async () => {
      if (serialized === savedDraft.current && (!requireRow || revision.current)) return;
      revision.current = await persistDraft(next, revision.current);
      savedDraft.current = serialized;
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* storage unavailable */ }
    });
    saveQueue.current = write;
    return write;
  }

  useEffect(() => {
    if (!draftLoaded || generating) return;
    const timer = setTimeout(async () => {
      if (JSON.stringify(draft) === savedDraft.current) {
        await saveQueue.current.catch(() => {});
        if (JSON.stringify(draft) === savedDraft.current) return;
      }
      setDraftStatus("Saving…");
      try {
        await queueDraftSave(draft);
        setDraftStatus("Saved ✓");
      } catch (error) {
        setDraftStatus(`Save failed — ${error.message}`);
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [draft, draftLoaded, generating]);

  // Jump to a random joke (never the one already showing). Prefers the live
  // table and falls back to the hardcoded list if it's empty/unreachable.
  const currentJoke = jokes.find((row) => row.id === jokeId);

  function shuffleJoke() {
    if (jokes.length) {
      const others = jokes.filter((j) => j.id !== jokeId);
      const pool = others.length ? others : jokes;
      const next = pool[Math.floor(Math.random() * pool.length)];
      setJoke(next.joke_text);
      setJokeId(next.id);
    } else {
      const others = FALLBACK_JOKES.filter((j) => j !== joke);
      const pool = others.length ? others : FALLBACK_JOKES;
      setJoke(pool[Math.floor(Math.random() * pool.length)]);
    }
  }

  async function loadPool() {
    setPoolStatus("loading");
    const results =
      await Promise.all([
        supabase
          .from("newsletter_reviews")
          .select("*")
          .eq("approved", true)
          .order("created_at", { ascending: false }),
        supabase
          .from("newsletter_shoutouts")
          .select("*")
          .eq("approved", true)
          .order("created_at", { ascending: false }),
        supabase
          .from("newsletter_updates")
          .select("*")
          .eq("approved", true)
          .order("update_date", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false }).order("id"),
        supabase.from("newsletter_issues").select("generated_content"),
      ]);

    if (results.some(({ error }) => error)) {
      setPoolStatus("error");
      return;
    }
    const [{ data: r }, { data: s }, { data: u }, { data: issues }] = results;

    // Collect IDs already published in a prior issue so each new cycle starts
    // with only the items added since the last "Generate".
    const usedReviewIds = new Set();
    const usedShoutoutIds = new Set();
    const usedUpdateIds = new Set();
    for (const issue of issues || []) {
      try {
        const snap = newsletterSnapshot(issue.generated_content);
        (snap.reviewIds || []).forEach((id) => usedReviewIds.add(id));
        (snap.shoutoutIds || []).forEach((id) => usedShoutoutIds.add(id));
        (snap.updateIds || []).forEach((id) => usedUpdateIds.add(id));
      } catch {
        /* skip malformed snapshot */
      }
    }

    setReviews((r || []).filter((row) => !usedReviewIds.has(row.id)));
    setShoutouts((s || []).filter((row) => !usedShoutoutIds.has(row.id)));
    setUpdates((u || []).filter((row) => !usedUpdateIds.has(row.id)));
    setPoolStatus("ready");
  }


  // Keep new articles at the end of the draft while preserving the chosen order.
  // Missing/deleted/published IDs are ignored, so old drafts still work.
  const orderedUpdates = useMemo(
    () => orderNewsletterUpdates(updates, updateOrder),
    [updates, updateOrder],
  );

  function moveUpdate(draggedId, targetId) {
    if (draggedId == null || targetId == null || String(draggedId) === String(targetId)) return;
    const next = [...orderedUpdates];
    const from = next.findIndex((item) => String(item.id) === String(draggedId));
    const to = next.findIndex((item) => String(item.id) === String(targetId));
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setUpdateOrder(next.map((item) => item.id));
  }

  function moveUpdateByDirection(id, offset) {
    const index = orderedUpdates.findIndex((item) => String(item.id) === String(id));
    const target = orderedUpdates[index + offset];
    if (target) moveUpdate(id, target.id);
  }

  // Success messages fade after a few seconds; errors stay put until the next
  // action, so a failed save can't disappear before it's been read.
  function flash(msg) {
    setStatusIsError(false);
    setStatus(msg);
    setTimeout(() => setStatus(""), 3000);
  }

  function flashError(msg) {
    setStatusIsError(true);
    setStatus(msg);
  }

  /* ---------------- Add / Edit Review ---------------- */
  const emptyReviewForm = {
    source: "Google",
    rating: 5,
    reviewer_name: "",
    review_text: "",
    response: "",
    review_date: todayISO(),
  };
  const [reviewForm, setReviewForm] = useState(emptyReviewForm);
  // null = adding a new review; an id = editing that existing one.
  const [editingReviewId, setEditingReviewId] = useState(null);

  async function addReview(e) {
    e.preventDefault();
    if (!reviewForm.review_text.trim()) return flash("Review text is required.");
    const fields = { ...reviewForm, rating: Number(reviewForm.rating), review_date: reviewForm.review_date || null };

    if (editingReviewId) {
      const { error } = await supabase
        .from("newsletter_reviews")
        .update(fields)
        .eq("id", editingReviewId);
      if (error) return flashError(`Error: ${error.message}`);
      flash("Review saved ✓");
    } else {
      const { error } = await supabase
        .from("newsletter_reviews")
        .insert([{ ...fields, approved: true }]);
      if (error) return flashError(`Error: ${error.message}`);
      flash("Review added ✓");
    }
    setReviewForm(emptyReviewForm);
    setEditingReviewId(null);
    loadPool();
  }

  // Load an existing review into the form so it can be corrected.
  function editReview(r) {
    setEditingReviewId(r.id);
    setReviewForm({
      source: r.source || "Google",
      rating: r.rating || 5,
      reviewer_name: r.reviewer_name || "",
      review_text: r.review_text || "",
      response: r.response || "",
      review_date: r.review_date || todayISO(),
    });
    setActiveSection("review");
  }

  function cancelEditReview() {
    setEditingReviewId(null);
    setReviewForm(emptyReviewForm);
  }

  // Remove a single review — used to clear a double-post without having to
  // wipe everything else already added to the issue.
  async function deleteReview(id) {
    const { error } = await supabase
      .from("newsletter_reviews")
      .delete()
      .eq("id", id);
    if (error) return flashError(`Error: ${error.message}`);
    if (editingReviewId === id) cancelEditReview();
    flash("Review deleted ✓");
    loadPool();
  }

  /* ---------------- Add / Edit Shout-Out ---------------- */
  const emptyShoutForm = {
    employee_name: "",
    department: "",
    submitted_by: session?.name || "Leadership",
    shoutout_text: "",
    image_url: "",
  };
  const [shoutForm, setShoutForm] = useState(emptyShoutForm);
  // null = adding a new shout-out; an id = editing that existing one.
  const [editingShoutoutId, setEditingShoutoutId] = useState(null);

  async function addShoutout(e) {
    e.preventDefault();
    if (!shoutForm.employee_name.trim() || !shoutForm.shoutout_text.trim())
      return flash("Employee name and shout-out text are required.");

    const table = supabase.from("newsletter_shoutouts");
    const { error } = editingShoutoutId
      ? await table.update(shoutForm).eq("id", editingShoutoutId)
      : await table.insert({ ...shoutForm, approved: true });
    if (error) return flashError(`Error: ${error.message}`);
    flash(editingShoutoutId ? "Shout-out saved ✓" : "Shout-out added ✓");

    setShoutForm(emptyShoutForm);
    setEditingShoutoutId(null);
    loadPool();
  }

  // Load an existing shout-out into the form so it can be corrected.
  function editShoutout(s) {
    setEditingShoutoutId(s.id);
    setShoutForm({
      employee_name: s.employee_name || "",
      department: s.department || "Sales",
      submitted_by: s.submitted_by || session?.name || "Leadership",
      shoutout_text: s.shoutout_text || "",
      image_url: s.image_url || "",
    });
    setActiveSection("shoutout");
  }

  function cancelEditShoutout() {
    setEditingShoutoutId(null);
    setShoutForm(emptyShoutForm);
  }

  async function deleteShoutout(id) {
    const { error } = await supabase
      .from("newsletter_shoutouts")
      .delete()
      .eq("id", id);
    if (error) return flashError(`Error: ${error.message}`);
    if (editingShoutoutId === id) cancelEditShoutout();
    flash("Shout-out deleted ✓");
    loadPool();
  }

  /* ---------------- Add / Edit Company Update ---------------- */
  const emptyUpdateForm = {
    title: "",
    description: "",
    category: "Company",
    update_date: todayISO(),
    image_url: "",
  };
  const [updateForm, setUpdateForm] = useState(emptyUpdateForm);
  // null = adding a new update; an id = editing that existing one.
  const [editingUpdateId, setEditingUpdateId] = useState(null);
  // Shows a spinner label while an uploaded image is being downscaled.
  const [imageBusy, setImageBusy] = useState(false);

  // Read an uploaded image file, downscale it to a sensible max width, and
  // store it as a base64 data URL on the form. We keep it inline (rather than
  // Supabase Storage) so it needs no bucket setup and gets baked into the
  // "Copy as Image" newsletter paste with no CORS issues.
  async function handleImageFile(file, setForm) {
    if (!file) return;
    if (!file.type.startsWith("image/"))
      return flash("Please choose an image file.");
    setImageBusy(true);
    try {
      const dataUrl = await downscaleImage(file, 1000, 0.82);
      setForm((f) => ({ ...f, image_url: dataUrl }));
    } catch {
      flash("Couldn't read that image. Try a different file.");
    } finally {
      setImageBusy(false);
    }
  }

  async function addUpdate(e) {
    e.preventDefault();
    if (!updateForm.title.trim() || !updateForm.description.trim())
      return flash("Title and description are required.");

    const fields = { ...updateForm, update_date: updateForm.update_date || null };
    const table = supabase.from("newsletter_updates");
    const { error } = editingUpdateId
      ? await table.update(fields).eq("id", editingUpdateId)
      : await table.insert({ ...fields, approved: true });
    if (error) return flashError(`Error: ${error.message}`);
    flash(editingUpdateId ? "Update saved ✓" : "Update added ✓");
    setUpdateForm(emptyUpdateForm);
    setEditingUpdateId(null);
    loadPool();
  }

  // Load an existing update into the form so it can be corrected.
  function editUpdate(u) {
    setEditingUpdateId(u.id);
    setUpdateForm({
      title: u.title || "",
      description: u.description || "",
      category: u.category || "Company",
      update_date: u.update_date || todayISO(),
      image_url: u.image_url || "",
    });
    setActiveSection("update");
  }

  function cancelEditUpdate() {
    setEditingUpdateId(null);
    setUpdateForm(emptyUpdateForm);
  }

  async function deleteUpdate(id) {
    const { error } = await supabase
      .from("newsletter_updates")
      .delete()
      .eq("id", id);
    if (error) return flashError(`Error: ${error.message}`);
    if (editingUpdateId === id) cancelEditUpdate();
    flash("Update deleted ✓");
    loadPool();
  }

  /* ---------------- New Hires ---------------- */
  const [hireForm, setHireForm] = useState({
    name: "",
    department: "",
    title: "",
    start_date: "",
  });

  // Recent roster hires, newest first, to quick-add from
  const recentRoster = useMemo(
    () =>
      [...employees]
        .filter((e) => e.actual_start_date)
        .sort((a, b) => (a.actual_start_date < b.actual_start_date ? 1 : -1))
        .slice(0, 12),
    [employees]
  );

  function addHire() {
    if (!hireForm.name.trim() || !hireForm.start_date || hireForm.start_date > todayISO())
      return flashError("Enter the employee name and actual employment start date.");
    setNewHires((prev) => [
      ...prev,
      { ...hireForm, id: `${hireForm.name}-${prev.length}` },
    ]);
    setHireForm({
      name: "",
      department: "",
      title: "",
      start_date: "",
    });
  }

  function quickAddFromRoster(emp) {
    setNewHires((prev) => [
      ...prev,
      {
        id: `${emp.employee_id}-${prev.length}`,
        name: emp.employee_name,
        department: emp.department,
        title: emp.job_title,
        start_date: emp.actual_start_date,
      },
    ]);
  }

  function removeHire(id) {
    setNewHires((prev) => prev.filter((h) => h.id !== id));
  }

  /* ---------------- Celebrations (birthdays + anniversaries) ---------------- */
  const [birthdayForm, setBirthdayForm] = useState({
    name: "",
    department: "",
    date: "",
  });

  function addBirthday() {
    if (!birthdayForm.name.trim() || !birthdayForm.date) return flashError("Enter the name and confirmed birthday.");
    setBirthdays((prev) => [
      ...prev,
      { ...birthdayForm, id: `bday-${birthdayForm.name}-${prev.length}` },
    ]);
    setBirthdayForm({ name: "", department: "", date: "" });
  }

  function removeBirthday(id) {
    setBirthdays((prev) => prev.filter((b) => b.id !== id));
  }

  const [anniversaryForm, setAnniversaryForm] = useState({
    name: "",
    department: "",
    years: 1,
    start_date: "",
  });

  function addAnniversary() {
    if (!anniversaryForm.name.trim() || !anniversaryForm.start_date || anniversaryForm.start_date > todayISO())
      return flashError("Enter the employee name and actual employment start date.");
    setAnniversaries((prev) => [
      ...prev,
      {
        ...anniversaryForm,
        years: Number(anniversaryForm.years),
        id: `anniv-${anniversaryForm.name}-${prev.length}`,
      },
    ]);
    setAnniversaryForm({
      name: "",
      department: "",
      years: 1,
      start_date: "",
    });
  }

  function removeAnniversary(id) {
    setAnniversaries((prev) => prev.filter((a) => a.id !== id));
  }

  // Quick-add a roster anniversary — years are derived from hire date relative
  // to the issue year so the count is correct for the cycle being published.
  function quickAddAnniversary(emp) {
    const years = emp.actual_start_date
      ? Number(issueDate.slice(0, 4)) - Number(emp.actual_start_date.slice(0, 4))
      : 0;
    setAnniversaries((prev) => [
      ...prev,
      {
        id: `anniv-${emp.employee_id}-${prev.length}`,
        name: emp.employee_name,
        department: emp.department,
        years,
        start_date: emp.actual_start_date,
      },
    ]);
  }

  // Reps whose hire-date anniversary falls in the issue month — the natural
  // candidates to celebrate this cycle, newest milestone first.
  const anniversaryCandidates = useMemo(() => {
    const issueMonth = issueDate.slice(5, 7);
    return [...employees]
      .filter((e) => e.actual_start_date && e.actual_start_date.slice(5, 7) === issueMonth && e.actual_start_date.slice(0, 4) < issueDate.slice(0, 4))
      .sort((a, b) => (a.actual_start_date < b.actual_start_date ? -1 : 1));
  }, [employees, issueDate]);

  /* ---------------- Generate (save issue snapshot) ---------------- */
  async function generateIssue() {
    if (!draftLoaded || poolStatus !== "ready") return;
    setGenerating(true);
    try {
      await queueDraftSave(draft, true);
      const { error } = await supabase.rpc("ats_admin_publish_newsletter", {
        p_issue: {
          issue_name: issueName,
          issue_date: issueDate,
          joke,
          generated_content: JSON.stringify({
            newHires, birthdays, anniversaries,
            reviewIds: reviews.map((r) => r.id),
            shoutoutIds: shoutouts.map((s) => s.id),
            updateIds: orderedUpdates.map((u) => u.id),
          }),
        },
        p_joke_id: jokeId,
        p_draft_updated_at: revision.current,
      });
      if (error) throw error;
      revision.current = null;
      savedDraft.current = JSON.stringify({
        ...draft, newHires: [], birthdays: [], anniversaries: [], updateOrder: [],
      });
      setNewHires([]);
      setBirthdays([]);
      setAnniversaries([]);
      setUpdateOrder([]);
      setDraftStatus("");
      flash("Issue published. Open the Published Newsletter tab to view it.");
      await loadPool();
    } catch (error) {
      flashError(`Error saving issue: ${error.message}`);
    } finally {
      setGenerating(false);
    }
  }

  /* ---------------- Export PDF ---------------- */
  function exportPDF() {
    window.print();
  }

  // Copy an email-safe version of the newsletter to the clipboard as rich HTML
  // so it can be pasted straight into a Gmail/Outlook compose window. We write
  // both an HTML and a plain-text flavor; clients that ignore HTML get the text.
  async function copyForEmail() {
    const html = buildNewsletterEmailHTML({
      issueName,
      joke,
      updates: orderedUpdates,
      reviews,
      newHires,
      birthdays,
      anniversaries,
      shoutouts,
    });
    const text = buildNewsletterEmailText({
      issueName,
      joke,
      updates: orderedUpdates,
      reviews, shoutouts, newHires, birthdays, anniversaries,
    });
    try {
      await writeRichClipboard(html, text);
      setStatus("Newsletter copied — paste into a Gmail/Outlook compose window.");
    } catch {
      // Older browsers (or insecure origins) lack ClipboardItem; fall back to
      // copying the plain text so the action still does something useful.
      try {
        await navigator.clipboard.writeText(text);
        setStatus("Copied as plain text — rich formatting needs Chrome/Edge/Safari.");
      } catch {
        setStatus("Couldn't access the clipboard. Try again or use Export PDF.");
      }
    }
  }

  async function copyNewsletterImage(forOutlook = false) {
    const node = previewRef.current;
    if (!node) return;
    setStatus("Rendering image…");

    const image = renderNewsletterImage(node, forOutlook ? {
      filter: (element) => !element.hasAttribute?.("data-outlook-omit"),
    } : undefined);

    try {
      // Start the clipboard write within the click gesture, before rendering completes.
      const item = new ClipboardItem({ "image/png": image });
      await navigator.clipboard.write([item]);
      setStatus(forOutlook
        ? "Paste the image into Outlook, then use Copy Referral Buttons and paste below it."
        : "Newsletter image copied. Paste it into your message.");
    } catch {
      try {
        downloadNewsletterImage(await image, issueName);
        setStatus(forOutlook
          ? "PNG downloaded. Insert it inline in Outlook, then paste below it using Copy Referral Buttons."
          : "Clipboard unavailable. The newsletter image was downloaded.");
      } catch {
        setStatus("Couldn't render the image. Try again or use Export PDF.");
      }
    }
  }

  async function copyReferralButtons() {
    const text = buildNewsletterReferralText();
    try {
      await writeRichClipboard(buildNewsletterReferralHTML(), text);
      setStatus("Referral footer copied. Paste it below the newsletter image.");
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("Referral instructions and careers link copied as plain text.");
      } catch {
        setStatus(`Clipboard unavailable. ${referral.recruiting} ${referral.careersUrl}`);
      }
    }
  }

  return (
    <div className="bg-slate-100 text-slate-900 min-h-screen">
      {/* Toolbar — hidden when printing */}
      <div className="no-print sticky top-0 z-10 border-b bg-white px-6 py-4 shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Newsletter Dashboard
            </h1>
            <p className="text-sm text-slate-500">
              Draft, preview and export
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {draftStatus && (
              <span
                className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                  draftStatus.startsWith("Save failed")
                    ? "bg-rose-50 text-rose-700"
                    : "bg-slate-100 text-slate-600"
                }`}
                title="Your in-progress issue is saved to the shared database and follows you across computers."
              >
                {draftStatus}
              </span>
            )}
            {status && (
              <span
                className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                  statusIsError
                    ? "max-w-md bg-rose-50 text-rose-700"
                    : "bg-emerald-50 text-emerald-700"
                }`}
              >
                {status}
                {statusIsError && (
                  <button
                    onClick={() => setStatus("")}
                    className="ml-2 text-rose-500 hover:text-rose-700"
                    title="Dismiss"
                  >
                    ✕
                  </button>
                )}
              </span>
            )}
            <button
              onClick={generateIssue}
              disabled={generating || !draftLoaded || poolStatus !== "ready"}
              className={btnPrimary}
            >
              {generating ? "Generating…" : "Generate"}
            </button>
            <button onClick={exportPDF} disabled={!draftLoaded || poolStatus !== "ready"} className={btnGhost}>
              Export PDF
            </button>
            <button onClick={copyForEmail} disabled={!draftLoaded || poolStatus !== "ready"} className={btnGhost}>
              Copy for Email
            </button>
            <button onClick={() => copyNewsletterImage()} disabled={!draftLoaded || poolStatus !== "ready"} className={btnGhost}>
              Copy as Image
            </button>
            <button onClick={() => copyNewsletterImage(true)} disabled={!draftLoaded || poolStatus !== "ready"} className={btnGhost}>
              Copy for Outlook
            </button>
            <button onClick={copyReferralButtons} disabled={!draftLoaded || poolStatus !== "ready"} className={btnGhost}>
              Copy Referral Buttons
            </button>

          </div>
        </div>
      </div>

      {poolStatus === "error" && (
        <p role="alert" className="no-print p-4">Newsletter content could not be loaded. <button className="underline" onClick={loadPool}>Retry</button></p>
      )}
      {rosterError && <p role="alert" className="no-print p-4">The workforce roster could not be loaded.</p>}
      <fieldset disabled={!draftLoaded || generating || poolStatus !== "ready"} className="mx-auto grid max-w-7xl gap-6 px-6 py-6 lg:grid-cols-[420px_1fr]">
        {/* ---------- Left: data forms ---------- */}
        <div className="no-print space-y-4">
          <div className="flex flex-wrap gap-2">
            {SECTIONS.map((s) => (
              <button
                key={s.key}
                onClick={() => setActiveSection(s.key)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  activeSection === s.key
                    ? "bg-slate-900 text-white"
                    : "bg-white text-slate-600 border border-slate-200"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm">
            {/* Issue setup */}
            {activeSection === "setup" && (
              <div className="space-y-4">
                <h2 className="text-lg font-bold">Issue Setup</h2>
                <div>
                  <label htmlFor="newsletter-issue-name" className={labelCls}>Issue Name</label>
                  <input id="newsletter-issue-name"
                    className={inputCls}
                    value={issueName}
                    onChange={(e) => setIssueName(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="newsletter-issue-date" className={labelCls}>Issue Date</label>
                  <input id="newsletter-issue-date"
                    type="date"
                    className={inputCls}
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="newsletter-joke" className={labelCls}>Opening Joke</label>
                  <textarea id="newsletter-joke"
                    rows={3}
                    className={inputCls}
                    value={joke}
                    onChange={(e) => { setJoke(e.target.value); setJokeId(null); }}
                  />
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={shuffleJoke}
                      className="text-sm font-semibold text-amber-600 hover:underline"
                    >
                      🎲 Shuffle joke
                    </button>
                    {currentJoke && (
                      <span className="text-xs text-slate-400">
                        {currentJoke.category} · used {currentJoke.used_count}×
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Add / edit reviews */}
            {activeSection === "review" && (
              <div className="space-y-4">
              <form onSubmit={addReview} className="space-y-4">
                <h2 className="text-lg font-bold">
                  {editingReviewId ? "Edit Review" : "Add Review"}
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Source</label>
                    <select
                      className={inputCls}
                      value={reviewForm.source}
                      onChange={(e) =>
                        setReviewForm({ ...reviewForm, source: e.target.value })
                      }
                    >
                      {REVIEW_SOURCES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Rating</label>
                    <select
                      className={inputCls}
                      value={reviewForm.rating}
                      onChange={(e) =>
                        setReviewForm({ ...reviewForm, rating: e.target.value })
                      }
                    >
                      {[5, 4, 3, 2, 1].map((n) => (
                        <option key={n} value={n}>
                          {n} ★
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Reviewer Name</label>
                  <input
                    className={inputCls}
                    value={reviewForm.reviewer_name}
                    onChange={(e) =>
                      setReviewForm({
                        ...reviewForm,
                        reviewer_name: e.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Review Text *</label>
                  <textarea
                    rows={3}
                    className={inputCls}
                    value={reviewForm.review_text}
                    onChange={(e) =>
                      setReviewForm({
                        ...reviewForm,
                        review_text: e.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>
                    Leadership Response{" "}
                    <span className="font-normal text-slate-400">
                      (optional — great for critical reviews)
                    </span>
                  </label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    placeholder="How we're addressing this feedback…"
                    value={reviewForm.response}
                    onChange={(e) =>
                      setReviewForm({
                        ...reviewForm,
                        response: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button className={btnPrimary}>
                    {editingReviewId ? "Save Review" : "Add Review"}
                  </button>
                  {editingReviewId && (
                    <button
                      type="button"
                      onClick={cancelEditReview}
                      className={btnGhost}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              {/* Existing reviews — fix a typo or remove a double-post. */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-700">
                  Reviews in this issue ({reviews.length})
                </h3>
                {reviews.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No reviews yet. Add one above and it appears here and in the
                    preview.
                  </p>
                ) : (
                  reviews.map((r) => (
                    <div
                      key={r.id}
                      className={`rounded-lg border px-3 py-2 ${
                        editingReviewId === r.id
                          ? "border-amber-400 bg-amber-50"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-800">
                            {r.reviewer_name || "Customer"}
                          </p>
                          <p className="text-xs text-slate-500">
                            <span className="text-amber-500">
                              {"★".repeat(r.rating || 5)}
                            </span>{" "}
                            · {r.source}
                            {r.review_date ? ` · ${r.review_date}` : ""}
                          </p>
                          <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                            {r.review_text}
                          </p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => editReview(r)}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteReview(r.id)}
                            className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              </div>
            )}

            {/* Add / edit shout-outs */}
            {activeSection === "shoutout" && (
              <div className="space-y-4">
              <form onSubmit={addShoutout} className="space-y-4">
                <h2 className="text-lg font-bold">
                  {editingShoutoutId ? "Edit Shout-Out" : "Add Shout-Out"}
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Employee Name *</label>
                    <select
                      aria-label="Select an employee from the current workforce"
                      className={inputCls}
                      value=""
                      onChange={(event) => {
                        const employee = employees.find((row) => row.employee_id === event.target.value);
                        if (employee) setShoutForm({
                          ...shoutForm, employee_name: employee.employee_name, department: employee.department ?? "",
                        });
                      }}
                    >
                      <option value="">Choose from workforce</option>
                      {employees.map((employee) => (
                        <option key={employee.employee_id} value={employee.employee_id}>{employee.employee_name}</option>
                      ))}
                    </select>
                    <input
                      className={inputCls}
                      value={shoutForm.employee_name}
                      onChange={(e) =>
                        setShoutForm({
                          ...shoutForm,
                          employee_name: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Department</label>
                    <select
                      className={inputCls}
                      value={shoutForm.department}
                      onChange={(e) =>
                        setShoutForm({
                          ...shoutForm,
                          department: e.target.value,
                        })
                      }
                    >
                      <option value="">Unspecified</option>
                      {departmentOptions.map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Submitted By</label>
                  <input
                    className={inputCls}
                    value={shoutForm.submitted_by}
                    onChange={(e) =>
                      setShoutForm({
                        ...shoutForm,
                        submitted_by: e.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Shout-Out Text *</label>
                  <textarea
                    rows={3}
                    className={inputCls}
                    value={shoutForm.shoutout_text}
                    onChange={(e) =>
                      setShoutForm({
                        ...shoutForm,
                        shoutout_text: e.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Image (optional)</label>
                  {shoutForm.image_url ? (
                    <div className="flex items-start gap-3">
                      <img
                        src={shoutForm.image_url}
                        alt="Shout-out preview"
                        className="h-24 w-24 rounded-lg border border-slate-200 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShoutForm({ ...shoutForm, image_url: "" })
                        }
                        className={btnGhost}
                      >
                        Remove image
                      </button>
                    </div>
                  ) : (
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        handleImageFile(e.target.files?.[0], setShoutForm)
                      }
                      className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-amber-500 file:px-4 file:py-2 file:text-sm file:font-bold file:text-slate-950 hover:file:bg-amber-400"
                    />
                  )}
                  {imageBusy && (
                    <p className="mt-1 text-xs text-slate-400">Processing image…</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button className={btnPrimary} disabled={imageBusy}>
                    {editingShoutoutId ? "Save Shout-Out" : "Add Shout-Out"}
                  </button>
                  {editingShoutoutId && (
                    <button
                      type="button"
                      onClick={cancelEditShoutout}
                      className={btnGhost}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              {/* Existing shout-outs — fix a typo or remove a double-post. */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-700">
                  Shout-outs in this issue ({shoutouts.length})
                </h3>
                {shoutouts.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No shout-outs yet. Add one above and it appears here and in
                    the preview.
                  </p>
                ) : (
                  shoutouts.map((s) => (
                    <div
                      key={s.id}
                      className={`rounded-lg border px-3 py-2 ${
                        editingShoutoutId === s.id
                          ? "border-amber-400 bg-amber-50"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2">
                          {s.image_url && (
                            <img
                              src={s.image_url}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded border border-slate-200 object-cover"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-800">
                              {s.employee_name}
                            </p>
                            <p className="text-xs text-slate-500">
                              {s.department}
                              {s.submitted_by ? ` · by ${s.submitted_by}` : ""}
                            </p>
                            <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                              {s.shoutout_text}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => editShoutout(s)}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteShoutout(s.id)}
                            className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              </div>
            )}

            {/* Add / edit company updates */}
            {activeSection === "update" && (
              <div className="space-y-4">
              <form onSubmit={addUpdate} className="space-y-4">
                <h2 className="text-lg font-bold">
                  {editingUpdateId ? "Edit Company Update" : "Add Company Update"}
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Category</label>
                    <input
                      className={inputCls}
                      value={updateForm.category}
                      onChange={(e) =>
                        setUpdateForm({
                          ...updateForm,
                          category: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Date</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={updateForm.update_date}
                      onChange={(e) =>
                        setUpdateForm({
                          ...updateForm,
                          update_date: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="newsletter-update-title" className={labelCls}>Title *</label>
                  <input id="newsletter-update-title"
                    className={inputCls}
                    value={updateForm.title}
                    onChange={(e) =>
                      setUpdateForm({ ...updateForm, title: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label htmlFor="newsletter-update-description" className={labelCls}>Description *</label>
                  <textarea id="newsletter-update-description"
                    rows={3}
                    className={inputCls}
                    value={updateForm.description}
                    onChange={(e) =>
                      setUpdateForm({
                        ...updateForm,
                        description: e.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Image (optional)</label>
                  {updateForm.image_url ? (
                    <div className="flex items-start gap-3">
                      <img
                        src={updateForm.image_url}
                        alt="Update preview"
                        className="h-24 w-24 rounded-lg border border-slate-200 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setUpdateForm({ ...updateForm, image_url: "" })
                        }
                        className={btnGhost}
                      >
                        Remove image
                      </button>
                    </div>
                  ) : (
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) =>
                        handleImageFile(e.target.files?.[0], setUpdateForm)
                      }
                      className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-amber-500 file:px-4 file:py-2 file:text-sm file:font-bold file:text-slate-950 hover:file:bg-amber-400"
                    />
                  )}
                  {imageBusy && (
                    <p className="mt-1 text-xs text-slate-400">Processing image…</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button className={btnPrimary} disabled={imageBusy}>
                    {editingUpdateId ? "Save Changes" : "Add Update"}
                  </button>
                  {editingUpdateId && (
                    <button
                      type="button"
                      onClick={cancelEditUpdate}
                      className={btnGhost}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>

              {/* Existing updates — edit a typo or remove one entirely. */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-700">
                  Updates in this issue ({updates.length})
                </h3>
                {updates.length > 1 && (
                  <p className="text-xs text-slate-500">Drag the grip to reorder. Changes save automatically and appear in the newsletter preview.</p>
                )}
                {updates.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No updates yet. Add one above and it appears here and in the
                    preview.
                  </p>
                ) : (
                  orderedUpdates.map((u, index) => (
                    <div
                      key={u.id}
                      onDragOver={(event) => {
                        if (draggedUpdateId.current != null) event.preventDefault();
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        moveUpdate(draggedUpdateId.current, u.id);
                        draggedUpdateId.current = null;
                      }}
                      className={`rounded-lg border px-3 py-2 ${
                        editingUpdateId === u.id
                          ? "border-amber-400 bg-amber-50"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2">
                          <div className="flex shrink-0 flex-col items-center gap-1">
                            <span
                              draggable
                              role="button"
                              tabIndex={0}
                              aria-label={`Drag to reorder ${u.title}`}
                              title="Drag to reorder"
                              onDragStart={(event) => {
                                draggedUpdateId.current = u.id;
                                event.dataTransfer.effectAllowed = "move";
                                event.dataTransfer.setData("text/plain", String(u.id));
                              }}
                              onDragEnd={() => { draggedUpdateId.current = null; }}
                              className="cursor-grab select-none rounded px-1 text-lg leading-6 text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:cursor-grabbing"
                            >
                              ⠿
                            </span>
                            <button type="button" disabled={index === 0} onClick={() => moveUpdateByDirection(u.id, -1)} aria-label={`Move ${u.title} up`} title="Move up" className="text-xs text-slate-500 disabled:opacity-25">▲</button>
                            <button type="button" disabled={index === orderedUpdates.length - 1} onClick={() => moveUpdateByDirection(u.id, 1)} aria-label={`Move ${u.title} down`} title="Move down" className="text-xs text-slate-500 disabled:opacity-25">▼</button>
                          </div>
                          {u.image_url && (
                            <img
                              src={u.image_url}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded border border-slate-200 object-cover"
                            />
                          )}
                          <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-800">
                            {u.title}
                          </p>
                          <p className="text-xs text-slate-500">
                            {u.category} · {u.update_date}
                          </p>
                          <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                            {u.description}
                          </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => editUpdate(u)}
                            className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteUpdate(u.id)}
                            className="rounded-md border border-rose-200 px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
              </div>
            )}

            {/* New hires */}
            {activeSection === "hires" && (
              <div className="space-y-4">
                <h2 className="text-lg font-bold">New Hires</h2>

                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <label className={labelCls}>Name *</label>
                    <input
                      className={inputCls}
                      value={hireForm.name}
                      onChange={(e) =>
                        setHireForm({ ...hireForm, name: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Department</label>
                    <select
                      className={inputCls}
                      value={hireForm.department}
                      onChange={(e) =>
                        setHireForm({ ...hireForm, department: e.target.value })
                      }
                    >
                      <option value="">Unspecified</option>
                      {departmentOptions.map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Start Date</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={hireForm.start_date}
                      onChange={(e) =>
                        setHireForm({ ...hireForm, start_date: e.target.value })
                      }
                    />
                  </div>
                  <div className="col-span-2">
                    <label className={labelCls}>Title / Role</label>
                    <input
                      className={inputCls}
                      value={hireForm.title}
                      onChange={(e) =>
                        setHireForm({ ...hireForm, title: e.target.value })
                      }
                    />
                  </div>
                </div>
                <button type="button" onClick={addHire} className={btnPrimary}>
                  Add Hire
                </button>

                <div>
                  <p className="mb-2 text-sm font-semibold text-slate-600">
                    Quick-add from roster
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {recentRoster.map((emp) => (
                      <button
                        key={emp.employee_id}
                        type="button"
                        onClick={() => quickAddFromRoster(emp)}
                        className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        + {emp.employee_name}
                      </button>
                    ))}
                  </div>
                </div>

                {newHires.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-sm font-semibold text-slate-600">
                      Selected this issue ({newHires.length})
                    </p>
                    {newHires.map((h) => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"
                      >
                        <span>
                          {h.name}{" "}
                          <span className="text-slate-400">· {h.department}</span>
                        </span>
                        <button
                          onClick={() => removeHire(h.id)}
                          className="text-rose-500 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Celebrations — birthdays & anniversaries */}
            {activeSection === "celebrations" && (
              <div className="space-y-6">
                <h2 className="text-lg font-bold">Celebrations</h2>

                {/* Birthdays */}
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-700">
                    🎂 Birthdays
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className={labelCls}>Name *</label>
                      <input
                        className={inputCls}
                        value={birthdayForm.name}
                        onChange={(e) =>
                          setBirthdayForm({
                            ...birthdayForm,
                            name: e.target.value,
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Department</label>
                      <select
                        className={inputCls}
                        value={birthdayForm.department}
                        onChange={(e) =>
                          setBirthdayForm({
                            ...birthdayForm,
                            department: e.target.value,
                          })
                        }
                      >
                        <option value="">Unspecified</option>
                      {departmentOptions.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Date</label>
                      <input
                        type="date"
                        className={inputCls}
                        value={birthdayForm.date}
                        onChange={(e) =>
                          setBirthdayForm({
                            ...birthdayForm,
                            date: e.target.value,
                          })
                        }
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addBirthday}
                    className={btnPrimary}
                  >
                    Add Birthday
                  </button>

                  {birthdays.length > 0 && (
                    <div className="space-y-2">
                      {birthdays.map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"
                        >
                          <span>
                            {b.name}{" "}
                            <span className="text-slate-400">
                              · {b.department}
                            </span>
                          </span>
                          <button
                            onClick={() => removeBirthday(b.id)}
                            className="text-rose-500 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Work anniversaries */}
                <div className="space-y-3 border-t border-slate-100 pt-5">
                  <h3 className="text-sm font-bold text-slate-700">
                    🎉 Work Anniversaries
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2">
                      <label className={labelCls}>Name *</label>
                      <input
                        className={inputCls}
                        value={anniversaryForm.name}
                        onChange={(e) =>
                          setAnniversaryForm({
                            ...anniversaryForm,
                            name: e.target.value,
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Years</label>
                      <input
                        type="number"
                        min={1}
                        className={inputCls}
                        value={anniversaryForm.years}
                        onChange={(e) =>
                          setAnniversaryForm({
                            ...anniversaryForm,
                            years: e.target.value,
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Department</label>
                      <select
                        className={inputCls}
                        value={anniversaryForm.department}
                        onChange={(e) =>
                          setAnniversaryForm({
                            ...anniversaryForm,
                            department: e.target.value,
                          })
                        }
                      >
                        <option value="">Unspecified</option>
                      {departmentOptions.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className={labelCls}>Start Date</label>
                      <input
                        type="date"
                        className={inputCls}
                        value={anniversaryForm.start_date}
                        onChange={(e) =>
                          setAnniversaryForm({
                            ...anniversaryForm,
                            start_date: e.target.value,
                          })
                        }
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addAnniversary}
                    className={btnPrimary}
                  >
                    Add Anniversary
                  </button>

                  <div>
                    <p className="mb-2 text-sm font-semibold text-slate-600">
                      This month&rsquo;s roster milestones
                    </p>
                    {anniversaryCandidates.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {anniversaryCandidates.map((emp) => (
                          <button
                            key={emp.employee_id}
                            type="button"
                            onClick={() => quickAddAnniversary(emp)}
                            className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            + {emp.employee_name} (
                            {Number(issueDate.slice(0, 4)) -
                              Number(emp.actual_start_date.slice(0, 4))}
                            y)
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        No roster hire-date anniversaries in this issue&rsquo;s
                        month.
                      </p>
                    )}
                  </div>

                  {anniversaries.length > 0 && (
                    <div className="space-y-2">
                      {anniversaries.map((a) => (
                        <div
                          key={a.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"
                        >
                          <span>
                            {a.name}{" "}
                            <span className="text-slate-400">
                              · {a.years}y · {a.department}
                            </span>
                          </span>
                          <button
                            onClick={() => removeAnniversary(a.id)}
                            className="text-rose-500 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <p className="text-xs text-slate-400">
            Reviews, shout-outs and updates save to Supabase instantly and
            appear in the preview. Click <strong>Generate</strong> to publish
            the current preview to the private Published Newsletter tab. Published items are tied to that issue, so
            the next time you open this page you start fresh with only the new
            content for the next cycle.
          </p>
        </div>

        {/* ---------- Right: live preview ---------- */}
        <div id="newsletter-print" ref={previewRef}>
          <NewsletterContent
            issueName={issueName}
            joke={joke}
            updates={orderedUpdates}
            reviews={reviews}
            newHires={newHires}
            birthdays={birthdays}
            anniversaries={anniversaries}
            shoutouts={shoutouts}
          />
        </div>
      </fieldset>
    </div>
  );
}
