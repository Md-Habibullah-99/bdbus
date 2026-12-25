import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, useApp, useAct, Head, Btn, Field, Choice, Tick } from './lib.jsx';

const G = () => <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" /><path d="M17.500 11h-5.300v2.300h3a3 3 0 1 1-.9-3.300l1.700-1.700A5.400 5.400 0 1 0 17.500 11z" fill="#fff" /></svg>;
const F = () => <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" /><path d="M13.300 19v-6h2l.4-2.500h-2.400V9c0-.8.3-1.300 1.400-1.300h1.100V5.500l-1.700-.1c-2 0-3.200 1.200-3.200 3.300v1.800H8.700V13h2.200v6z" fill="#fff" /></svg>;

export function Login() {
  const nav = useNavigate(), { state } = useLocation(), [q] = useSearchParams(), { setUser, providers, toast } = useApp(), [act, busy] = useAct(), [f, set] = useState({ who: '', password: '', remember: true });
  useEffect(() => { const o = q.get('oauth'); if (o) toast(o === 'off' ? 'This sign-in is not set up yet' : 'That sign-in did not work. Please try again.', true); }, []);
  const done = (r) => { setUser(r.user); nav(state?.to || '/', { replace: true }); };
  const social = (p) => (providers[p] ? location.assign('/auth/' + p) : toast(`${p === 'google' ? 'Google' : 'Facebook'} sign-in is not set up yet. Use your mobile number.`, true));
  return <form className="page login" onSubmit={(e) => { e.preventDefault(); act(async () => done(await api('POST', '/login', f))); }}>
    <img className="brand" src="/img/bus-blue.png" alt="BD Bus" />
    <Field aria-label="Email or mobile number" placeholder="Enter Email or mobile number" autoComplete="username" value={f.who} onChange={(e) => set({ ...f, who: e.target.value })} required />
    <Field aria-label="Password" type="password" placeholder="Password" autoComplete="current-password" value={f.password} onChange={(e) => set({ ...f, password: e.target.value })} required />
    <div className="between small"><label className="check"><input type="checkbox" checked={f.remember} onChange={(e) => set({ ...f, remember: e.target.checked })} />Remember me</label><Link to="/forgot">Forgot password?</Link></div>
    <Btn type="submit" busy={busy}>Log in</Btn><Btn soft busy={busy} onClick={() => act(async () => done(await api('POST', '/guest')))}>Continue without login</Btn>
    <div className="or">or</div><div className="two"><button type="button" className="box social" onClick={() => social('google')}><G />Google</button><button type="button" className="box social" onClick={() => social('facebook')}><F />Facebook</button></div>
    <p className="foot">Don’t have an account? <Link to="/signup">Sign up</Link></p>
  </form>;
}
export const rules = (p) => [['At least 6 characters', p.length >= 6], ['At least 1 number', /\d/.test(p)], ['Both upper and lowercase letters', /[a-z]/.test(p) && /[A-Z]/.test(p)]];
export const Rules = ({ p }) => <ul className="rules">{rules(p).map(([t, ok]) => <li key={t} className={ok ? 'ok' : ''}><Tick on={ok} />{t}</li>)}</ul>;
export function SignUp() {
  const nav = useNavigate(), { setUser } = useApp(), [act, busy] = useAct(), [step, setStep] = useState(0), [f, set] = useState({ type: 'student', name: '', phone: '', studentId: '', university: '', password: '' }), st = f.type === 'student';
  const bind = (k) => ({ value: f[k], onChange: (e) => set({ ...f, [k]: e.target.value }), required: true });
  if (!step) return <div className="page"><Head title="Select who you are" back="/login" /><div className="grow" />
    <div role="radiogroup" aria-label="Who are you" className="stack"><Choice on={st} onClick={() => set({ ...f, type: 'student' })}><span>Student</span></Choice><Choice on={!st} onClick={() => set({ ...f, type: 'general' })}><span>General</span></Choice></div>
    <p className="small">***Student fare is for one trip a day</p><Btn onClick={() => setStep(1)}>Next</Btn><p className="foot small">By next, you accept all <Link to="/legal/terms">Terms of Use</Link> and <Link to="/legal/privacy">Privacy Policy</Link>.</p></div>;
  return <form className="page" onSubmit={(e) => { e.preventDefault(); act(async () => { setUser((await api('POST', '/signup', f)).user); nav('/', { replace: true }); }); }}>
    <Head title={st ? 'Sign up for Student' : 'Sign up'} back={() => setStep(0)} />
    <div className="intro"><h2>Create an account</h2><p>{st ? 'Students travel at a reduced fare on one trip a day.' : 'Save your stops and payment methods, and keep your tickets in one place.'}</p></div>
    {st && <Field label="Student ID number" placeholder="Your student ID" {...bind('studentId')} />}<Field label="Your Name" autoComplete="name" placeholder="Full name" {...bind('name')} />{st && <Field label="University Name" autoComplete="organization" placeholder="Your university" {...bind('university')} />}
    <Field label="Mobile Number" type="tel" autoComplete="tel" placeholder="01XXXXXXXXX" {...bind('phone')} /><Field label="Password" type="password" autoComplete="new-password" placeholder="Set your password" {...bind('password')} /><Rules p={f.password} />
    <Btn type="submit" busy={busy}>Sign up</Btn><p className="foot">Already have an account? <Link to="/login">Log in</Link></p></form>;
}
export const Success = ({ children, to = '/' }) => <div className="page done"><img src="/img/success.png" alt="" /><h2>{children}</h2><Link className="btn" to={to} replace>Continue</Link></div>;
export function Forgot() {
  const { toast } = useApp(), [act, busy] = useAct(), [step, setStep] = useState(0), [f, set] = useState({ who: '', code: '', password: '' }), bind = (k) => ({ value: f[k], onChange: (e) => set({ ...f, [k]: e.target.value }), required: true });
  if (step === 2) return <Success to="/login">You successfully changed your password!</Success>;
  return <form className="page" onSubmit={(e) => { e.preventDefault(); act(async () => { if (!step) { await api('POST', '/forgot', f); toast('If the account exists, a 6 digit code is on its way.'); setStep(1); } else { await api('POST', '/forgot/confirm', f); setStep(2); } }); }}>
    <Head title="Forgot password" back="/login" /><div className="intro"><p>{step ? 'Enter the 6 digit code and a new password. The code works for 15 minutes.' : 'Enter the mobile number or email of your account to get a reset code.'}</p></div>
    {!step ? <Field label="Email or mobile number" autoComplete="username" {...bind('who')} /> : <><Field label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...bind('code')} /><Field label="New Password" type="password" autoComplete="new-password" {...bind('password')} /><Rules p={f.password} /></>}
    <div className="grow" /><Btn type="submit" busy={busy}>{step ? 'Reset Password' : 'Send code'}</Btn></form>;
}
export function Legal() {
  const t = useParams().doc === 'terms';
  return <div className="page"><Head title={t ? 'Terms of Use' : 'Privacy Policy'} /><div className="prose"><p><b>Draft text. Have it checked before you open the service to the public.</b></p>{t ? <><p>A ticket is for one person, on the bus and time shown. It stays valid until 30 minutes after the bus is due at your stop.</p><p>The student fare is for one trip a day and you may be asked to show your student ID.</p><p>A seat you have not paid for online is held for 10 minutes. A cash reservation is held until the bus leaves your stop.</p><p>Arrival times are estimates and change with traffic.</p></> : <><p>We keep your name, mobile number, email, student details, saved stops, tickets, payments and messages so the service can work.</p><p>For cards and bank accounts we store the last 4 digits only.</p><p>Your location is used on your own phone to find near stops. It is not sent to us. A driver’s location is sent only during a trip.</p><p>A shared trip link shows the bus and the route, not your name.</p></>}</div></div>;
}
