import { useEffect, useState } from "react";
import { marketingDevClient as supabase } from "../lib/marketingDevClient";
import { newsletterSnapshot, orderNewsletterUpdates } from "../lib/newsletter";
import NewsletterContent from "../components/NewsletterContent";

const array = (value) => Array.isArray(value) ? value : [];

async function readIssueContent(snapshot, key, table, idsKey) {
  if (Array.isArray(snapshot[key])) return snapshot[key];
  const ids = array(snapshot[idsKey]);
  if (!ids.length) return [];
  const { data, error } = await supabase.from(table).select("*").in("id", ids);
  if (error) throw error;
  return orderNewsletterUpdates(data, ids, { includeUnlisted: false });
}

export default function Newsletter() {
  const [issues, setIssues] = useState([]);
  const [issueId, setIssueId] = useState("");
  const [historyStatus, setHistoryStatus] = useState("loading");
  const [content, setContent] = useState(null);
  const [contentError, setContentError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    async function loadHistory() {
      const { data, error } = await supabase.from("newsletter_issues")
        .select("id, issue_name, issue_date")
        .order("issue_date", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false, nullsFirst: false }).order("id");
      if (!live) return;
      if (error) {
        setHistoryStatus("error");
        return;
      }
      setIssues(data);
      setIssueId((current) => data.some((issue) => issue.id === current) ? current : data[0]?.id ?? "");
      setHistoryStatus("ready");
    }
    loadHistory();
    return () => { live = false; };
  }, [retry]);

  useEffect(() => {
    if (!issueId) return;
    let live = true;
    async function loadIssue() {
      try {
        const { data: issue, error } = await supabase.from("newsletter_issues")
          .select("id, issue_name, joke, generated_content").eq("id", issueId).single();
        if (error) throw error;
        const snapshot = newsletterSnapshot(issue.generated_content);
        const [reviews, shoutouts, updates] = await Promise.all([
          readIssueContent(snapshot, "reviews", "newsletter_reviews", "reviewIds"),
          readIssueContent(snapshot, "shoutouts", "newsletter_shoutouts", "shoutoutIds"),
          readIssueContent(snapshot, "updates", "newsletter_updates", "updateIds"),
        ]);
        if (live) setContent({ issue, snapshot, reviews, shoutouts, updates });
      } catch {
        if (live) setContentError(true);
      }
    }
    loadIssue();
    return () => { live = false; };
  }, [issueId, retry]);

  function retryLoad() {
    setHistoryStatus("loading");
    setContent(null);
    setContentError(false);
    setRetry((value) => value + 1);
  }

  return (
    <section className="min-h-screen bg-slate-100 px-6 py-8 text-slate-900">
      {historyStatus === "loading" && <p role="status">Loading published issues…</p>}
      {historyStatus === "ready" && (issues.length ? (
        <label className="mb-6 block font-semibold">
          Published issue
          <select className="ml-2 rounded border border-slate-300 bg-white p-2"
            value={issueId} onChange={(event) => {
              setContentError(false);
              setIssueId(event.target.value);
            }}>
            {issues.map((issue) => (
              <option key={issue.id} value={issue.id}>
                {issue.issue_name || "Orion Insider"}{issue.issue_date ? ` · ${issue.issue_date}` : ""}
              </option>
            ))}
          </select>
        </label>
      ) : <p>No published issues yet.</p>)}
      {(historyStatus === "error" || contentError) && (
        <p role="alert">Unable to load the published newsletter. <button className="underline" onClick={retryLoad}>Retry</button></p>
      )}
      {historyStatus === "ready" && issueId && !contentError && content?.issue.id !== issueId && (
        <p role="status">Loading issue…</p>
      )}
      {!contentError && content && content.issue.id === issueId && (
        <NewsletterContent
          issueName={content.issue.issue_name || "Orion Insider"}
          joke={content.issue.joke}
          updates={content.updates}
          reviews={content.reviews}
          shoutouts={content.shoutouts}
          newHires={array(content.snapshot.newHires)}
          birthdays={array(content.snapshot.birthdays)}
          anniversaries={array(content.snapshot.anniversaries)}
        />
      )}
    </section>
  );
}
