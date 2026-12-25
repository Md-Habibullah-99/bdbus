import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { CircleArrowLeft, UserRound, BusFront, CheckCircle2, Circle, Eye, EyeOff, AlarmClock } from 'lucide-react';

export async function api(method, path, body) {
  let r; const file = body instanceof Blob;
  try { r = await fetch('/api' + path, { method, headers: { 'X-BDBus': '1', ...(body ? { 'Content-Type': file ? body.type : 'application/json' } : {}) }, body: file ? body : body && JSON.stringify(body) }); }
  catch { throw new Error('No connection. Check your internet and try again.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(d?.error || 'Something went wrong. Please try again.'), { status: r.status });
  return d;
}
export const App = createContext(null);
export const useApp = () => useContext(App);
/** Load data, and reload every `every` ms while the page is visible. */
export function useLoad(path, every) {
  const [s, set] = useState({ data: null, error: null });
  const load = useCallback(async () => { if (!path) return; try { const data = await api('GET', path); set({ data, error: null }); } catch (error) { set((o) => ({ data: error.status ? null : o.data, error })); } }, [path]);
  useEffect(() => {
    let off = false; const go = () => !off && load(); set({ data: null, error: null }); go();
    const t = every && setInterval(() => document.visibilityState === 'visible' && go(), every); return () => { off = true; clearInterval(t); };
  }, [load, every]);
  return { ...s, reload: load, set: (data) => set({ data, error: null }) };
}
/** Run an action once at a time and show its error. */
export function useAct() {
  const { toast } = useApp(), [busy, setBusy] = useState(false), lock = useRef(false);
  return [async (fn) => { if (lock.current) return; lock.current = true; setBusy(true); try { return await fn(); } catch (e) { toast(e.message, true); } finally { lock.current = false; setBusy(false); } }, busy];
}
export const time = (ms) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' });
export const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric' });
export const when = (ms) => (day(ms) === day(Date.now()) ? time(ms) : `${day(ms)}, ${time(ms)}`);
export const mins = (a, b) => Math.max(1, Math.round((b - a) / 60000));
export const dist = (a, b) => { const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return 12742e3 * Math.asin(Math.sqrt(x)); };
export const meters = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} meter` : `${(m / 1000).toFixed(1)} km`);
export const PAY = { nagad: ['Nagad', 'mfs', '#ed1c24', '16167'], bkash: ['bKash', 'mfs', '#e2136e', '16247'], visa: ['Visa', 'card', '#1a3fa8', ''], dbbl: ['DBBL', 'bank', '#1d4a8f', '16216'], pubali: ['Pubali', 'bank', '#0b7a4b', ''], islami: ['Islami Bank Bangladesh', 'bank', '#0a5c36', '16259'], cash: ['Cash'] };

export async function share(title, text, path) {
  const url = location.origin + path;
  if (navigator.share) { try { await navigator.share({ title, text, url }); } catch { /* closed by the user */ } return null; }
  return copy(url) ? 'Link copied. Send it to anyone.' : url;
}
export function copy(s) {
  if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(s); return true; }
  const t = document.createElement('textarea'); t.value = s; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok;
}

/** Go back, or to `to` when this page was opened directly. */
export const goBack = (nav, to) => (history.state?.idx > 0 ? nav(-1) : nav(to, { replace: true }));

// ---- shared pieces
export function Head({ title, back, person, right, over }) {
  const nav = useNavigate(), { user } = useApp();
  return <header className={'head' + (over ? ' over' : '')}>
    {back === false ? <span /> : <button className="icon" aria-label="Back" onClick={() => (typeof back === 'function' ? back() : back ? nav(back) : goBack(nav, '/'))}><CircleArrowLeft strokeWidth={1.5} /></button>}
    <h1>{title}</h1>{right || (person && user?.role !== 'guest' ? <Link className="icon" to="/account" aria-label="Account"><UserRound /></Link> : <span />)}
  </header>;
}
export const Btn = ({ busy, soft, className = '', ...p }) => <button type="button" {...p} disabled={busy || p.disabled} className={`btn ${soft ? 'soft' : ''} ${className}`} />;
export function Field({ label, error, ...p }) {
  const [show, setShow] = useState(false), pw = p.type === 'password';
  return <label className="field">{label && <span>{label}</span>}<div><input {...p} type={pw && show ? 'text' : p.type} />{pw && <button type="button" className="icon" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff /> : <Eye />}</button>}</div></label>;
}
export const Tick = ({ on }) => (on ? <CheckCircle2 className="tick on" strokeWidth={1.5} /> : <Circle className="tick" strokeWidth={1.5} />);
export const Choice = ({ on, onClick, children }) => <button type="button" role="radio" aria-checked={on} className={'row box' + (on ? ' on' : '')} onClick={onClick}>{children}<Tick on={on} /></button>;
export const Logo = ({ p }) => <img className="logo" src={`/img/${p}.png`} alt="" />;
export const BusCard = ({ no, via, children, flat }) => <div className={flat ? 'buscard flat' : 'buscard box'}><BusFront strokeWidth={1.6} /><div><b>Bus No - {no}</b><small>({via})</small></div>{children}</div>;
export const At = ({ ms }) => <span className="at"><AlarmClock size={13} />{time(ms)}</span>;
export function Arc({ k }) {
  return <div className="arc"><div><b>{time(k.depAt)}</b><span>{k.from.name}</span></div>
    <svg viewBox="0 0 160 30" aria-hidden="true"><path d="M2 22Q80 4 158 22" fill="none" stroke="#9aa0b4" /><circle cx="2" cy="22" r="1.8" /><circle cx="158" cy="22" r="1.8" /><g transform="translate(70 3)" fill="#2d55de"><path d="M2 1h13l5 6v6H0V3a2 2 0 0 1 2-2z" /><path d="M2.500 3h4v4h-4zM8 3h4v4H8zM13.500 3h1l3 4h-4z" fill="#fff" /><circle cx="5" cy="13.500" r="2.200" stroke="#fff" /><circle cx="15" cy="13.500" r="2.200" stroke="#fff" /></g></svg>
    <div className="r"><b>{time(k.arrAt)}</b><span>{k.to.name}</span></div></div>;
}
export function Wait({ of, back }) {
  if (of?.error) return <div className="wait"><p>{of.error.message}</p><Btn soft onClick={of.reload}>Try again</Btn>{back && <Link to={back}>Go back</Link>}</div>;
  return <div className="wait" role="status"><i className="spin" /><span className="sr">Loading</span></div>;
}
export function Dialog({ onClose, label, children, className = '' }) {
  const ref = useRef();
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={className} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === ref.current && onClose()}>{children}</dialog>;
}
export const Sure = ({ text = 'Are you sure?', yes, onYes, onNo, busy }) => <Dialog label={text} onClose={onNo} className="sure"><div className="box q">{text}</div><div className="two"><button className="red" disabled={busy} onClick={onYes}>{yes}</button><button className="box" onClick={onNo}>No, keep it</button></div></Dialog>;
export const Avatar = ({ src, name }) => (src ? <img className="avatar" src={src} alt="" /> : <span className="avatar">{(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>);
