export default function ReferralBonusCard() {
  return <section className="rounded-xl border border-amber-300 bg-slate-950 p-6 text-white">
    <h3 className="text-2xl font-bold">Refer &amp; Earn</h3>
    <p className="mt-2">Employee referral rewards</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <div className="rounded-lg border border-slate-600 p-4"><strong>Sales Executive — $1,000</strong><p>$250 at 30 days · $250 at 6 months · $500 at 12 months</p></div>
      <div className="rounded-lg border border-slate-600 p-4"><strong>All other positions — $250</strong><p>$100 when they start · $150 at 90 days</p></div>
    </div>
    <p className="mt-4 text-sm">Contact recruiting to submit a referral while the new referral portal is being prepared.</p>
    <a className="mt-4 inline-block rounded bg-amber-300 px-4 py-2 font-bold text-slate-950" href="https://join-orion.com/careers">View Careers</a>
  </section>;
}
