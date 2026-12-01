import { REFERRAL_REWARDS } from "../lib/newsletter";

export default function ReferralBonusCard() {
  return <section className="rounded-xl border border-amber-300 bg-slate-950 p-6 text-white">
    <h3 className="text-2xl font-bold">Refer &amp; Earn</h3>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      {REFERRAL_REWARDS.map(({ label, total, milestones, eligibility }) => (
        <div key={label} className="rounded-lg border border-slate-600 p-4">
          <strong>{label} — {total}</strong>
          <p>{milestones}</p>
          {eligibility && <p className="mt-2 text-sm text-slate-300">{eligibility}</p>}
        </div>
      ))}
    </div>
    <a className="mt-4 inline-block rounded bg-amber-300 px-4 py-2 font-bold text-slate-950" href="https://join-orion.com/careers">View Careers</a>
  </section>;
}
