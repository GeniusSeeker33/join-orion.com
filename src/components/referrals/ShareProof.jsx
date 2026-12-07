import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';

const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'application/pdf': 'pdf' };
const statuses = { pending: 'Awaiting review', approved: 'Approved', rejected: 'New proof needed' };

export function EmployeeShareProof() {
  const [proof, setProof] = useState(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.rpc('read_my_sales_share_proof').then(({ data, error }) => {
      if (!active) return;
      if (error) setError('Unable to load your checklist. Refresh to try again.');
      else setProof(data);
    });
    return () => { active = false; };
  }, []);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('proof');
    if (busy || !file?.size || file.size > 2 * 1024 * 1024 || !extensions[file.type]) {
      setError('Choose a PNG, JPEG, or PDF up to 2 MiB.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const encoded = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const channel = form.get('channel');
      const { error } = await supabase.rpc('submit_sales_share_proof', {
        p_channel: channel, p_mime: file.type, p_base64: encoded,
      });
      if (error) throw error;
      setProof({ state: 'pending', channel });
    } catch (error) {
      setError(error.message || 'Unable to upload proof. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="ref-card" aria-labelledby="share-proof-title">
    <h2 id="share-proof-title">Referral payment checklist</h2>
    <ol>
      <li>Share the recruiting flyer and your personal application link in a social post or a sent email.</li>
      <li>Upload a screenshot or PDF showing what you shared. Cover recipient addresses and unrelated messages.</li>
      <li>Recruiting reviews your proof. Approved proof is required before a referral milestone can be paid.</li>
    </ol>
    <p role="status">{proof === undefined ? 'Loading proof status…' : statuses[proof?.state] || 'Proof needed'}</p>
    {proof?.state === 'rejected' && <p>{proof.review_note}</p>}
    {error && <p role="alert">{error}</p>}
    {(proof === null || proof?.state === 'rejected') && <form onSubmit={submit}>
      <label>Sharing method<select name="channel" required>
        <option value="">Choose a method</option><option value="social">Social post</option><option value="email">Sent email</option>
      </select></label>
      <label>Proof of sharing<input type="file" name="proof" accept={Object.keys(extensions).join(',')} required /></label>
      <button className="ref-primary" disabled={busy}>{busy ? 'Uploading…' : 'Upload proof'}</button>
    </form>}
  </section>;
}

export function AdminShareProof({ onReviewed }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function list() {
    const { data, error } = await supabase.rpc('list_sales_share_proof');
    if (error) throw error;
    return data;
  }

  useEffect(() => {
    let active = true;
    list().then(data => { if (active) setItems(data); })
      .catch(() => { if (active) setError('Unable to load sharing proof.'); });
    return () => { active = false; };
  }, []);

  async function download(submission) {
    setError('');
    try {
      const { data, error } = await supabase.rpc('download_sales_share_proof', { p_submission: submission });
      if (error) throw error;
      if (!data || !extensions[data.mime_type]) throw new Error('Proof is unavailable.');
      const bytes = Uint8Array.from(atob(data.base64.replace(/\s/g, '')), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: data.mime_type }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'orion-share-proof.' + extensions[data.mime_type];
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setError(error.message || 'Unable to download proof.'); }
  }

  async function review(event, submission) {
    event.preventDefault();
    if (busy) return;
    const approve = event.nativeEvent.submitter?.value === 'approve';
    const note = new FormData(event.currentTarget).get('note').trim();
    if (!approve && !note) { setError('Enter a reason for requesting new proof.'); return; }
    setBusy(true);
    setError('');
    try {
      const { error } = await supabase.rpc('review_sales_share_proof', {
        p_submission: submission, p_approve: approve, p_note: note,
      });
      if (error) throw error;
      setItems(await list());
      await onReviewed();
    } catch (error) { setError(error.message || 'Unable to review proof.'); }
    finally { setBusy(false); }
  }

  return <section className="ref-card"><h2>Sharing proof review</h2>
    <p>Verify that the flyer and personal application link appear in a social post or sent email.</p>
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && <p>No proof submitted yet.</p>}
    {items?.map(item => <article key={item.submission_id} className="ref-card">
      <h3>{item.name}</h3><p>{item.channel === 'email' ? 'Sent email' : 'Social post'} · {statuses[item.state]}</p>
      <button onClick={() => download(item.submission_id)}>Download proof</button>
      {item.state === 'pending' && <form onSubmit={event => review(event, item.submission_id)}>
        <label>Reason if new proof is needed<input name="note" maxLength={1000} /></label>
        <div className="ref-actions"><button disabled={busy} value="approve">Approve proof</button>
          <button disabled={busy} value="reject">Request new proof</button></div>
      </form>}
    </article>)}
  </section>;
}
