import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { track } from "@vercel/analytics";
import { ArrowRight, ArrowUpRight, Briefcase, Check, ChevronDown, Clock, DollarSign, MapPin } from "lucide-react";
import { supabase } from "../../lib/supabaseClient";
import VisitorCounter from "../../VisitorCounter.jsx";
import "./recruitmentLanding.css";

const jobFacts = [
  { field: "pay", label: "Compensation", icon: DollarSign },
  { field: "location", label: "Location", icon: MapPin },
  { field: "hours", label: "Schedule", icon: Clock },
  { field: "employment_type", label: "Employment type", icon: Briefcase },
];

const utmFields = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

export function useActiveJob(jobId, attempt) {
  const [result, setResult] = useState(null);

  useEffect(() => {
    const request = new AbortController();

    async function loadJob() {
      try {
        if (!supabase) throw new Error("Supabase is unavailable");

        const { data, error } = await supabase
          .from("job_postings")
          .select("id, title, is_active, pay, location, hours, employment_type, description")
          .eq("id", jobId)
          .abortSignal(request.signal)
          .maybeSingle();

        if (error) throw error;
        if (!request.signal.aborted) {
          const job = data?.id === jobId && data.is_active === true ? data : null;
          setResult({ jobId, attempt, job, status: job ? "active" : "unavailable" });
        }
      } catch {
        if (!request.signal.aborted) setResult({ jobId, attempt, status: "error" });
      }
    }

    loadJob();
    return () => request.abort();
  }, [jobId, attempt]);

  return result?.jobId === jobId && result.attempt === attempt ? result : { status: "loading" };
}

function Copy({ paragraphs }) {
  return <div className="recruit-copy">{paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}</div>;
}

function JobAction({ status, href, analytics, placement, onRetry, children }) {
  if (status === "active") {
    return (
      <Link
        className="recruit-apply"
        to={href}
        onClick={() => track("recruitment_apply_click", { ...analytics, placement })}
      >
        {children} <ArrowRight size={20} aria-hidden="true" />
      </Link>
    );
  }

  return (
    <div className="recruit-status">
      <p role="status">
        {status === "loading" && "Checking position availability…"}
        {status === "unavailable" && "This position is not currently accepting applications."}
        {status === "error" && "We couldn't check position availability. Please try again."}
      </p>
      {status === "error" && <button type="button" onClick={onRetry}>Try again</button>}
      {status !== "loading" && <Link to="/careers">Explore other careers <ArrowUpRight size={15} aria-hidden="true" /></Link>}
    </div>
  );
}

export default function RecruitmentLandingPage({ config, visitorPage }) {
  const { key, search } = useLocation();
  const [attempt, setAttempt] = useState(0);
  const { job, status } = useActiveJob(config.jobId, attempt);
  const trackedVisit = useRef(null);
  const trackedVideo = useRef(null);

  const incoming = new URLSearchParams(search);
  const application = new URLSearchParams({ job: config.jobId });
  for (const field of utmFields) {
    if (incoming.has(field)) application.set(field, incoming.get(field));
  }
  if (incoming.has("ref")) application.set("ref", incoming.get("ref"));
  if (!application.get("utm_source")) application.set("utm_source", "join_orion");
  if (!application.get("utm_medium")) application.set("utm_medium", "landing_page");
  if (!application.get("utm_campaign")) application.set("utm_campaign", config.campaign);

  // Keep free-form URL values out of custom analytics properties.
  const attribution = utmFields.filter((field) => incoming.get(field)).join(",") || "direct";
  const analytics = { job_id: config.jobId, campaign: config.campaign, attribution };

  useEffect(() => {
    const visit = `${key}:${config.jobId}`;
    if (trackedVisit.current === visit) return;
    trackedVisit.current = visit;
    // The global Analytics component already records the page view.
    track("recruitment_campaign_attribution", { job_id: config.jobId, campaign: config.campaign, attribution });
  }, [key, config.jobId, config.campaign, attribution]);

  useEffect(() => {
    const previous = document.title;
    document.title = `${config.title} Careers | Orion Wholesale`;
    return () => { document.title = previous; };
  }, [config.title]);

  const action = {
    status,
    href: `/careers?${application}`,
    analytics,
    onRetry: () => setAttempt((value) => value + 1),
  };

  return (
    <div className="recruit">
      <header className="recruit-header">
        <div className="recruit-wrap recruit-nav">
          <Link to="/"><img src="/orion-logo-white.png" alt="Orion Wholesale" width="142" /></Link>
          <Link to="/careers">All Careers <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </div>
      </header>

      <main>
        <section className="recruit-hero" aria-labelledby="recruit-headline">
          <div className="recruit-wrap recruit-hero-grid">
            <div className="recruit-hero-content">
              <p className="recruit-eyebrow">{config.eyebrow}</p>
              <h1 id="recruit-headline">{config.headline}</h1>
              <p className="recruit-role">{job?.title || config.title}</p>
              <Copy paragraphs={config.heroCopy} />
              <JobAction {...action} placement="hero">Apply for this opportunity</JobAction>
            </div>
            {config.heroPhoto ? (
              <img className="recruit-hero-photo" src={config.heroPhoto.src} alt={config.heroPhoto.alt} />
            ) : (
              <div className="recruit-industrial" aria-hidden="true">
                <div className="recruit-rack"><i /><i /><i /></div>
                <div className="recruit-rack"><i /><i /><i /></div>
                <div className="recruit-rack"><i /><i /><i /></div>
              </div>
            )}
          </div>
          {job && (
            <dl className="recruit-wrap recruit-facts">
              {jobFacts.map(({ field, label, icon: Icon }) => job[field] && (
                <div className="recruit-fact" key={field}>
                  <Icon size={19} aria-hidden="true" />
                  <dt>{label}</dt>
                  <dd>{job[field]}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="recruit-section">
          <div className="recruit-wrap recruit-split">
            <h2>{config.introduction.title}</h2>
            <Copy paragraphs={config.introduction.copy} />
          </div>
        </section>

        <section className="recruit-section recruit-panel">
          <div className="recruit-wrap">
            <h2>The opportunity</h2>
            <div className="recruit-cards">
              {config.features.map(({ icon: Icon, title, copy }) => (
                <article key={title}>
                  <Icon size={26} aria-hidden="true" />
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="recruit-section">
          <div className="recruit-wrap recruit-split">
            <h2>We're looking for someone who…</h2>
            <ul className="recruit-qualifications">
              {config.qualifications.map((item) => (
                <li key={item}><Check size={18} aria-hidden="true" /> <span>{item}</span></li>
              ))}
            </ul>
          </div>
        </section>

        <section className="recruit-section recruit-panel">
          <div className="recruit-wrap recruit-split">
            <div>
              <p className="recruit-eyebrow">Experience meets opportunity</p>
              <h2>{config.experience.title}</h2>
            </div>
            <Copy paragraphs={config.experience.copy} />
            {config.secondaryPhoto && (
              <img className="recruit-media" src={config.secondaryPhoto.src} alt={config.secondaryPhoto.alt} loading="lazy" />
            )}
            {config.leadershipVideo && (
              <video
                className="recruit-media"
                aria-label="Leadership video"
                controls
                playsInline
                preload="none"
                src={config.leadershipVideo.src}
                poster={config.leadershipVideo.poster}
                onPlay={() => {
                  if (trackedVideo.current === key) return;
                  trackedVideo.current = key;
                  track("recruitment_leadership_video_play", analytics);
                }}
              >
                {config.leadershipVideo.captions && (
                  <track kind="captions" src={config.leadershipVideo.captions} srcLang="en" label="English" default />
                )}
              </video>
            )}
          </div>
        </section>

        {job?.description && (
          <section className="recruit-section recruit-description">
            <details className="recruit-wrap">
              <summary><h2>Full job description</h2><ChevronDown aria-hidden="true" /></summary>
              <p>{job.description}</p>
            </details>
          </section>
        )}

        <section className="recruit-section recruit-closing">
          <div className="recruit-wrap">
            <h2>{config.closing.title}</h2>
            <p>{config.closing.copy}</p>
            <JobAction {...action} placement="closing">Apply Now — {config.title}</JobAction>
          </div>
        </section>
      </main>

      <footer className="recruit-footer">
        <div className="recruit-wrap">ORION WHOLESALE <span>·</span> GO ALL IN</div>
        {visitorPage && <div className="mt-3 flex justify-center"><VisitorCounter page={visitorPage} /></div>}
      </footer>
    </div>
  );
}
