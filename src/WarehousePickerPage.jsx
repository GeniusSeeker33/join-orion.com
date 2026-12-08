import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Clock, DollarSign, MapPin } from "lucide-react";
import { useActiveJob } from "./components/recruitment/RecruitmentLandingPage";
import { warehousePickerCopy, warehousePickerJobId } from "./components/recruitment/warehousePickerPosting";

export default function WarehousePickerPage() {
  const [params, setParams] = useSearchParams();
  const [attempt, setAttempt] = useState(0);
  const lang = params.get("lang") === "es" ? "es" : "en";
  const copy = warehousePickerCopy[lang];
  const { job, status } = useActiveJob(warehousePickerJobId, attempt);
  const application = new URLSearchParams({ job: warehousePickerJobId });
  for (const field of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    if (params.get(field)) application.set(field, params.get(field));
  }
  for (const [field, value] of Object.entries({
    utm_source: "join_orion", utm_medium: "landing_page", utm_campaign: "warehouse_picker_packer",
  })) {
    if (!application.has(field)) application.set(field, value);
  }

  useEffect(() => {
    const previousTitle = document.title;
    document.title = copy.title + " | Orion Wholesale";
    return () => { document.title = previousTitle; };
  }, [copy.title]);

  function changeLanguage(language) {
    const next = new URLSearchParams(params);
    next.set("lang", language);
    setParams(next);
  }

  const facts = [
    [job?.location, MapPin],
    [job?.pay === "$16.00/hour (+$1.00/hr after 90 days)" ? copy.standardPay : job?.pay, DollarSign],
    [job?.hours === "M-F, 8:00 AM – 4:30 PM" ? copy.standardHours : job?.hours, Clock],
  ];

  return <div className="recruit" lang={lang}>
    <header className="recruit-header">
      <div className="recruit-wrap recruit-nav flex-wrap gap-4 py-4">
        <Link to="/"><img src="/orion-logo-white.png" alt="Orion Wholesale" width="142" /></Link>
        <div className="flex flex-wrap items-center gap-4">
          <Link to="/careers">{copy.careers}</Link>
          <div className="inline-flex gap-1 rounded-lg border border-white/25 p-1" role="group"
            aria-label={lang === "es" ? "Idioma" : "Language"}>
            {["en", "es"].map(language => (
              <button key={language} type="button" lang={language} aria-pressed={language === lang}
                onClick={() => changeLanguage(language)}
                className={`rounded px-3 py-2 text-sm font-semibold ${language === lang ? "bg-amber-300 text-slate-950" : "text-white"}`}>
                {language === "en" ? "English" : "Español"}
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
    <main className="recruit-wrap py-14">
      <div className="mx-auto max-w-3xl space-y-8">
        <div>
          <h1 className="mb-4 text-4xl font-black sm:text-5xl">{copy.title}</h1>
          <p className="text-lg text-white/80">{copy.intro}</p>
        </div>
        {status === "active" ? <>
          <dl className="grid gap-3 sm:grid-cols-3">
            {facts.map(([value, Icon], i) => value && <div key={copy.facts[i]} className="rounded-xl border border-white/15 p-4">
              <dt className="mb-2 flex items-center gap-2 font-semibold text-amber-300"><Icon size={18} aria-hidden="true" />{copy.facts[i]}</dt>
              <dd className="text-sm text-white/85">{value}</dd>
            </div>)}
          </dl>
          <div>
            <Link to={`/careers?${application}`} className="recruit-apply">{copy.apply} <ArrowRight size={20} aria-hidden="true" /></Link>
            <p className="mt-2 text-sm text-white/70">{copy.formLanguage}</p>
          </div>
        </> : <div className="recruit-status">
          <p role="status">{status === "unavailable" ? copy.closed : copy[status]}</p>
          {status === "error" && <button type="button" onClick={() => setAttempt(value => value + 1)}>{copy.retry}</button>}
        </div>}
        {copy.sections.map(([title, items]) => <section key={title} className="rounded-xl border border-white/15 bg-white/5 p-5 sm:p-6">
          <h2 className="mb-3 text-xl font-bold">{title}</h2>
          <ul className="list-disc space-y-2 pl-5 text-white/80">{items.map(item => <li key={item}>{item}</li>)}</ul>
        </section>)}
      </div>
    </main>
    <footer className="recruit-footer">ORION WHOLESALE</footer>
  </div>;
}
