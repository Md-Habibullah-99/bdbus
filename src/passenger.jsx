import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Sun, Cloud, CloudRain, UserRound, LocateFixed, Search, CircleArrowUp, House, BriefcaseBusiness, MapPin, ArrowUp, ArrowDown, ArrowRight, X, Circle, Landmark, Share, PhoneCall, MessageCircle, Pencil, Wallet, Copy, Bell, CircleHelp, Star } from 'lucide-react';
import QR from 'qrcode';
import Map from './Map.jsx';
import { api, useApp, useLoad, useAct, Head, Btn, Choice, Logo, BusCard, At, Arc, Wait, Dialog, PAY, time, when, mins, dist, meters, share, copy, day } from './lib.jsx';

const nearest = (city, here) => (here?.lat ? city.stops.map((s) => ({ ...s, m: dist(here, s) })).sort((a, b) => a.m - b.m) : []);
const OPEN = ['pending', 'reserved', 'valid', 'active'];

export function Home() {
  const { user, city, here, locate, unread } = useApp(), sky = useLoad('/weather').data, open = useLoad('/tickets', 20000).data?.find((k) => OPEN.includes(k.status)), near = nearest(city, here)[0], nav = useNavigate();
  useEffect(() => { if (!here) locate(); }, []);
  const Icon = !sky || /Sunny|Clear/.test(sky.text) ? Sun : /Rain|Thunder/.test(sky.text) ? CloudRain : Cloud;
  return <div className="screen"><Map user={here?.lat ? here : null} picked={near && { id: near.id, name: near.name, lat: near.lat, lng: near.lng }} />
    <header className="head over home"><span className="sky"><Icon size={20} />{sky ? `${sky.temp}° C, ${sky.text}` : 'Dhaka'}</span><nav><Link className="icon" to="/notifications" aria-label={`Notifications${unread ? `, ${unread} new` : ''}`}><Bell />{unread > 0 && <i className="badge" />}</Link>{user.role === 'guest' ? <Link className="login-link" to="/login">Log in</Link> : <Link className="icon" to="/account" aria-label="Account"><UserRound /></Link>}</nav></header>
    <div className="float top"><button className="where" onClick={() => nav('/plan')}><LocateFixed />Where from?</button><button className="where" onClick={() => nav('/plan?focus=to')}><Search />Where to?</button>
      {open && <Link className="openticket" to={open.status === 'pending' ? `/pay/${open.id}` : open.status === 'active' ? `/journey/${open.id}` : `/ticket/${open.id}`}><b>Bus {open.busNo} at {time(open.depAt)}</b><span>{open.from.name} to {open.to.name} · {{ pending: 'Finish payment', reserved: 'Pay at the counter', valid: 'Ticket ready', active: 'On the way' }[open.status]}</span><ArrowRight /></Link>}</div>
    <div className="dome"><button className="nearchip" onClick={() => (near ? nav('/near') : locate())}><LocateFixed size={18} />{near ? `${near.name} - ${meters(near.m)}` : here === 'far' ? 'You are outside Dhaka' : here === 'off' ? 'Turn on your location' : 'Finding your stop…'}</button>
      <button className="domebtn" onClick={() => nav('/near')}><CircleArrowUp size={26} strokeWidth={1.5} /><b>NEAR YOU</b><span>BUS STOP</span></button></div></div>;
}
export function Near() {
  const { city, here, locate } = useApp(), [i, setI] = useState(0), list = nearest(city, here).slice(0, 4), s = list[i];
  useEffect(() => { if (!here) locate(); }, []);
  if (!s) return <div className="page"><Head title="Near you" /><div className="wait"><p>{here === 'far' ? 'You seem to be outside Dhaka, so there is no stop near you.' : here === 'off' ? 'Your location is off. Allow it in your browser to see the nearest bus stop.' : 'Finding your location…'}</p>{here === 'off' && <Btn soft onClick={locate}>Try again</Btn>}<Link className="btn" to="/plan">Choose a stop yourself</Link></div></div>;
  const walk = Math.max(1, Math.round(s.m * 1.3 / 75));
  return <div className="screen"><Map path={[{ lat: here.lat, lng: here.lng }, { name: s.name, lat: s.lat, lng: s.lng }]} endMin={walk} user={here} pad={[150, 60, 60, 60]} /><Head over />
    <div className="panel"><div className="chips">{list.map((x, n) => <button key={x.id} className={n === i ? 'on' : ''} onClick={() => setI(n)}>{x.name} - {meters(x.m)}</button>)}</div><p className="center">About {walk} min walk. Collect tickets from the counter, or buy here.</p><Link className="btn" to={`/plan?from=${s.id}&focus=to`}>Plan from {s.name}</Link></div></div>;
}
const match = (s, q) => { q = q.trim().toLowerCase(); return !q || s.name.toLowerCase().includes(q) || (s.alias || '').toLowerCase().includes(q); };
function Shortcuts({ onPick }) {
  const { user } = useApp(), a = useLoad(user.role === 'passenger' ? '/addresses' : null).data;
  if (user.role !== 'passenger') return null; const I = { home: House, work: BriefcaseBusiness, other: Star };
  return <div className="shortcuts">{['home', 'work'].map((k) => { const x = a?.find((y) => y.kind === k), C = I[k]; return x ? <button key={k} onClick={() => onPick(x.stopId)}><C size={18} />{x.stop}</button> : <Link key={k} to={`/addresses/set?kind=${k}`}><C size={18} />Set {k}</Link>; })}{a?.filter((x) => x.kind === 'other').map((x) => <button key={x.id} onClick={() => onPick(x.stopId)}><Star size={18} />{x.label}</button>)}</div>;
}
export function Plan() {
  const { city, here, locate } = useApp(), [q, setQ] = useSearchParams(), nav = useNavigate(), by = (i) => city.stops.find((s) => s.id === Number(i)), from = by(q.get('from')), to = by(q.get('to'));
  const [edit, setEdit] = useState(q.get('focus') === 'to' ? 'to' : from ? (to ? null : 'to') : 'from'), [word, setWord] = useState(''), toRef = useRef(), fromRef = useRef();
  const res = useLoad(from && to && from !== to ? `/search?from=${from.id}&to=${to.id}` : null, 30000), near = useMemo(() => nearest(city, here), [city, here]);
  useEffect(() => { if (!here) locate(); }, []); useEffect(() => { ({ from: fromRef, to: toRef })[edit]?.current?.focus(); }, [edit]);
  const pick = (id) => { const n = { from: from?.id, to: to?.id, [edit || (from ? 'to' : 'from')]: id }; if (n.from === n.to) n[edit === 'from' ? 'to' : 'from'] = undefined; setQ(Object.fromEntries(Object.entries(n).filter(([, v]) => v)), { replace: true }); setWord(''); setEdit(!n.from ? 'from' : !n.to ? 'to' : null); };
  const list = (word || !near.length || edit === 'to' ? city.stops : near).filter((s) => match(s, word) && s.id !== (edit === 'to' ? from?.id : to?.id)).slice(0, word ? 8 : edit === 'from' && near.length ? 5 : 50);
  const box = (k, cur, Icon, ref) => <label className={'where' + (edit === k ? ' on' : '')}><Icon /><input ref={ref} aria-label={k === 'from' ? 'Where from' : 'Where to'} placeholder={k === 'from' ? 'Where from?' : 'Where to?'} value={edit === k ? word : cur?.name || ''} onFocus={() => { setEdit(k); setWord(''); }} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && word && list[0] && pick(list[0].id)} /></label>;
  return <div className="screen"><Map user={here?.lat ? here : null} path={from && to && res.data?.buses[0] ? res.data.buses[0].path : null} picked={!to && from ? { id: from.id, name: from.name, lat: from.lat, lng: from.lng } : null} pad={[330, 50, 40, 50]} /><Head over title="Plan your journey" person />
    <div className="float top">{box('from', from, LocateFixed, fromRef)}{box('to', to, Search, toRef)}
      <div className="results">{edit ? <>{list.map((s) => <button key={s.id} className="res" onClick={() => pick(s.id)}><MapPin size={18} />{s.name}{s.m != null && s.m < 5000 ? ` - ${meters(s.m)}` : ''}</button>)}{!list.length && <p className="res">No stop matches “{word}”.</p>}</>
        : res.error ? <p className="res">{res.error.message}</p> : !res.data ? <p className="res">Looking for buses…</p> : <>
          {res.data.buses.map((b) => <button key={b.route + '-' + b.dep + b.date} disabled={!b.seats} className="res bus" onClick={() => nav('/bus?' + new URLSearchParams({ route: b.route, dir: b.dir, date: b.date, dep: b.dep, from: from.id, to: to.id }))}><b>{b.busNo}</b><small>({b.via}){b.seats < 6 && <em>{b.seats ? `${b.seats} seats left` : 'Full'}</em>}</small><span><At ms={b.depAt} /><i>{b.fare} tk{b.student ? ' · student' : ''}</i></span></button>)}
          {!res.data.buses.length && <div className="res none"><b>No direct bus on this way.</b>{res.data.change.map((c) => <span key={c.first + c.second}>Take <b>{c.first}</b> to {c.at.name}, then <b>{c.second}</b>. About {c.min} min on the bus. <button className="link" onClick={() => setQ({ from: from.id, to: c.at.id }, { replace: true })}>See the first bus</button></span>)}</div>}</>}</div>
      <Shortcuts onPick={(id) => pick(id)} /></div></div>;
}
export function Bus() {
  const { search } = useLocation(), nav = useNavigate(), { user } = useApp(), o = useLoad('/quote' + search), methods = useLoad('/methods').data, [mode, setMode] = useState('digital'), [menu, setMenu] = useState(false), [act, busy] = useAct(), b = o.data, saved = methods?.[0];
  if (!b) return <div className="page"><Head /><Wait of={o} back="/plan" /></div>;
  const go = () => act(async () => { const k = await api('POST', '/tickets', { ...Object.fromEntries(new URLSearchParams(search)), mode }); nav(mode === 'cash' ? `/ticket/${k.id}` : `/pay/${k.id}${saved ? `?method=${saved.id}` : ''}`, { replace: true }); });
  return <div className="screen"><Map path={b.path} endMin={mins(b.depAt, b.arrAt)} pad={[150, 70, 50, 70]} /><Head over />
    <div className="panel"><BusCard no={b.busNo} via={b.via}><span className="tk">{b.fare} tk</span></BusCard><p className="small between"><span>Leaves {b.from.name} at <b>{when(b.depAt)}</b></span><span>{b.student ? 'Student fare' : `${b.seats} seats free`}</span></p>
      <div className="paymode"><button aria-expanded={menu} onClick={() => setMenu(!menu)}>{mode === 'cash' ? 'Cash Payment' : 'Digital Payment'}{menu ? <ArrowDown size={20} /> : <ArrowUp size={20} />}</button>{mode === 'digital' && saved && <Link to="/payments/manage"><Logo p={saved.provider} />{PAY[saved.provider][0]}<ArrowRight size={18} /></Link>}
        {menu && <div className="paymenu"><button onClick={() => { setMode(mode === 'cash' ? 'digital' : 'cash'); setMenu(false); }}><Circle size={20} />{mode === 'cash' ? 'Digital Payment' : 'Cash Payment'}</button><button aria-label="Close" onClick={() => setMenu(false)}><X size={16} /></button></div>}</div>
      {mode === 'cash' && <p className="center small">We hold your seat. Pay and collect the ticket from the counter, or pay on the bus.</p>}<Btn busy={busy} onClick={go}>{mode === 'cash' ? 'Reserve with cash' : 'Payment'}</Btn></div></div>;
}

/** Account entry and confirmation for one payment. Test gateway: never asks for a PIN, CVV or full number on the server. */
export function PayPopup({ provider, method, amount, invoice, onClose, onPay, busy }) {
  const { user } = useApp(), [name, kind, color, help] = PAY[provider], [acc, setAcc] = useState(method ? method.account : kind === 'mfs' ? user.phone || '' : ''), digits = acc.replace(/\D/g, ''), ok = method || (kind === 'mfs' ? /^(88)?01[3-9]\d{8}$/.test(digits) : kind === 'card' ? /^\d{16}$/.test(digits) : /^\d{8,20}$/.test(digits));
  return <Dialog label={`Pay with ${name}`} onClose={onClose} className="popup"><form onSubmit={(e) => { e.preventDefault(); if (ok) onPay(method ? { method: method.id } : { provider, account: kind === 'mfs' ? digits : digits.slice(-4) }); }}>
    <div className="plogo">{provider === 'nagad' ? <img src="/img/nagad-full.png" alt="Nagad" /> : <><Logo p={provider} /><b>{name}</b></>}</div><div className="between amt"><div>Pay<small>Invoice: {invoice}</small></div><span>{amount} Tk</span></div>
    <div className="colour" style={{ background: color }}><label>Your {name} {kind === 'card' ? 'card' : 'account'} number<input inputMode="numeric" autoComplete="off" readOnly={!!method} value={acc} placeholder={kind === 'mfs' ? '01XXXXXXXXX' : kind === 'card' ? '16 digit card number' : 'Account number'} onChange={(e) => setAcc(e.target.value)} /></label><p>By clicking on Confirm, you are agreeing to the <Link to="/legal/terms">terms & conditions</Link></p></div>
    <div className="pbtn"><button type="button" onClick={onClose}>Close</button><button disabled={!ok || busy}>{busy ? 'Paying…' : 'Confirm'}</button></div><p className="phelp">{help && <><CircleHelp size={18} />{help} · </>}Test mode, no money is taken</p></form></Dialog>;
}
export function Methods({ amount, invoice, onPay, busy, start }) {
  const { user } = useApp(), saved = useLoad('/methods').data, [sel, setSel] = useState(null), [bank, setBank] = useState(false), [open, setOpen] = useState(false);
  useEffect(() => { if (!saved || sel) return; const d = saved.find((m) => String(m.id) === start); setSel(d ? 'm' + d.id : saved[0] ? 'm' + saved[0].id : 'nagad'); if (d) setOpen(true); }, [saved]);
  if (!saved) return <Wait />; const m = saved.find((x) => 'm' + x.id === sel), provider = m ? m.provider : sel;
  return <><div className="stack grow" role="radiogroup" aria-label="Payment method">
    {saved.map((x) => <Choice key={x.id} on={sel === 'm' + x.id} onClick={() => { setSel('m' + x.id); setBank(false); }}><Logo p={x.provider} /><span>{PAY[x.provider][0]}<small>{x.account}</small></span></Choice>)}{saved.length > 0 && <p className="small">Or pay with another account</p>}
    {['nagad', 'bkash', 'visa'].map((p) => <Choice key={p} on={sel === p} onClick={() => { setSel(p); setBank(false); }}><Logo p={p} /><span>{PAY[p][0]}</span></Choice>)}<Choice on={bank} onClick={() => { setBank(true); setSel('dbbl'); }}><Landmark size={20} /><span>Bank</span></Choice>
    {bank && <div className="banks">{['dbbl', 'pubali', 'islami'].map((p) => <Choice key={p} on={sel === p} onClick={() => setSel(p)}><Logo p={p} /><span>{PAY[p][0]}</span></Choice>)}</div>}{user.role === 'passenger' && <Link className="btn soft addnew" to="/payments/add">Add New method</Link>}</div>
    <Btn onClick={() => setOpen(true)} disabled={!provider}>Next</Btn>{open && provider && <PayPopup key={sel} provider={provider} method={m} amount={amount} invoice={invoice} busy={busy} onClose={() => setOpen(false)} onPay={onPay} />}</>;
}
export function Pay() {
  const { id } = useParams(), [q] = useSearchParams(), nav = useNavigate(), [act, busy] = useAct(), t = useLoad('/tickets/' + id), k = t.data;
  if (!k) return <div className="page"><Head title="Payment" /><Wait of={t} back="/" /></div>;
  if (k.status !== 'pending' && k.status !== 'reserved') return k.status === 'cancelled' ? <div className="page"><Head title="Payment" back="/" /><div className="wait"><p>This booking is closed. A seat is held for 10 minutes while you pay.</p><Link className="btn" to="/plan">Book again</Link></div></div> : <Navigate to={`/ticket/${id}`} replace />;
  return <div className="page"><Head title="Payment" person back="/" /><p className="small center">Bus {k.busNo}, {k.from.name} to {k.to.name}. {k.status === 'pending' && `Seat held until ${time(k.holdUntil)}.`}</p>
    <Methods amount={k.fare} invoice={k.id} busy={busy} start={q.get('method')} onPay={(b) => act(async () => { await api('POST', `/tickets/${id}/pay`, b); nav(`/ticket/${id}`, { replace: true }); })} /></div>;
}
async function savePicture(k, qr) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), F = (w, s) => { x.font = `${w} ${s}px "Inter Variable",sans-serif`; }; c.width = 900; c.height = 1340; x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 1340); x.fillStyle = '#2d55de'; x.fillRect(0, 0, 900, 150);
  const img = (s) => new Promise((r, e) => { const i = new Image(); i.onload = () => r(i); i.onerror = e; i.src = s; }), fit = (t, max, w, s) => { do F(w, s--); while (x.measureText(t).width > max && s > 12); };
  x.drawImage(await img('/img/bus-white.png'), 60, 35, 72, 80); x.fillStyle = '#fff'; F(800, 46); x.fillText('BD BUS', 160, 92); x.drawImage(await img(qr), 200, 190, 500, 500);
  x.fillStyle = '#000a2b'; x.textAlign = 'center'; F(600, 34); x.fillText(`Ticket ID: ${k.code}`, 450, 740); F(800, 44); x.fillText(`Bus No - ${k.busNo}`, 450, 830); fit(`(${k.via})`, 800, 400, 26); x.fillText(`(${k.via})`, 450, 875);
  x.textAlign = 'left'; F(700, 38); x.fillText(time(k.depAt), 70, 990); fit(k.from.name, 340, 400, 32); x.fillText(k.from.name, 70, 1035); x.textAlign = 'right'; F(700, 38); x.fillText(time(k.arrAt), 830, 990); fit(k.to.name, 340, 400, 32); x.fillText(k.to.name, 830, 1035);
  x.textAlign = 'center'; F(600, 32); x.fillText(`${day(k.depAt)}   ·   ${k.fare} tk${k.student ? ' (student)' : ''}`, 450, 1140); F(400, 26); x.fillText(`Valid until ${time(k.validUntil)}`, 450, 1190);
  const a = document.createElement('a'); a.download = `bdbus-ticket-${k.code}.png`; a.href = c.toDataURL('image/png'); a.click();
}
export function Ticket() {
  const { id } = useParams(), nav = useNavigate(), { toast } = useApp(), [act, busy] = useAct(), t = useLoad('/tickets/' + id, 6000), k = t.data, [qr, setQr] = useState(''), code = k?.code;
  useEffect(() => { if (code) QR.toDataURL('BDBUS:' + code, { width: 600, margin: 1, color: { dark: '#000a2b' }, errorCorrectionLevel: 'M' }).then(setQr); }, [code]);
  if (!k) return <div className="page"><Head title="Ticket" /><Wait of={t} back="/history" /></div>;
  if (k.status === 'pending') return <Navigate to={`/pay/${id}`} replace />;
  if (k.status === 'reserved') return <div className="screen"><Map path={k.path} endMin={mins(k.depAt, k.arrAt)} pad={[150, 70, 40, 70]} /><Head over back="/" /><div className="panel"><BusCard no={k.busNo} via={k.via}><span className="tk">{k.fare} tk</span></BusCard><div className="paymode"><span>Cash Payment</span><b>{code}</b></div><p className="center">Collect tickets from the counter</p><p className="center small">Show this number and pay {k.fare} tk before {when(k.depAt)}. The ticket opens here by itself.</p><Link className="btn" to={`/pay/${id}`}>Pay online instead</Link><button className="link" disabled={busy} onClick={() => act(async () => { await api('POST', `/tickets/${id}/cancel`); toast('Reservation cancelled'); nav('/', { replace: true }); })}>Cancel reservation</button></div></div>;
  const good = ['valid', 'active'].includes(k.status);
  return <div className="page ticket"><Head title="Ticket" back="/" right={good ? <button className="icon" aria-label="Share trip" onClick={async () => { const m = await share('BD Bus', `Follow bus ${k.busNo} to ${k.to.name}`, '/track/' + k.share); if (m) toast(m); }}><Share /></button> : null} />
    <div className={'qr' + (good ? '' : ' used')}>{qr && <img src={qr} alt={`QR code of ticket ${code}`} />}{!good && <b>{{ completed: 'Used', expired: 'Expired', cancelled: 'Cancelled' }[k.status]}</b>}</div><p className="center">Ticket ID: {code}</p><hr /><BusCard no={k.busNo} via={k.via}><At ms={k.depAt} /></BusCard><hr /><Arc k={k} />
    <p className="center small">{day(k.depAt)} · {k.fare} tk{k.student ? ' student fare' : ''}{good && k.status === 'valid' ? ` · Valid until ${time(k.validUntil)}` : ''}</p><div className="grow" />{good && <Btn onClick={() => nav(`/journey/${id}`)}>Show Bus live Status</Btn>}<Btn soft={good} disabled={!qr} onClick={() => savePicture(k, qr).catch(() => toast('The picture could not be made', true))}>Download your ticket</Btn></div>;
}
const status = (l) => (l.status === 'completed' ? 'Trip finished' : l.held ? `Stopped. ${l.delay} min late` : l.source === 'timetable' ? 'By timetable. The driver has not started yet' : `${l.source === 'gps' ? 'Live position' : 'On the way, position estimated'}${l.delay > 2 ? `. ${l.delay} min late` : ''}`);
const Stops = ({ l, from, to }) => { const a = l.stops.findIndex((s) => s.id === from), b = l.stops.findIndex((s) => s.id === to); return <ol className="line">{l.stops.slice(a, b + 1).map((s) => <li key={s.id} className={s.passed ? 'past' : ''}><time>{time(s.eta)}</time><i /><span>{s.name}</span></li>)}</ol>; };
export function Journey() {
  const { id } = useParams(), nav = useNavigate(), { toast } = useApp(), [act, busy] = useAct(), t = useLoad('/tickets/' + id, 5000), k = t.data, [up, setUp] = useState(false), [list, setList] = useState(false), was = useRef(), y = useRef();
  useEffect(() => { if (was.current === 'active' && k?.status === 'completed') nav('/thanks', { replace: true }); if (k) was.current = k.status; }, [k?.status]);
  if (!k) return <div className="page"><Head title="Journey" /><Wait of={t} back="/" /></div>;
  if (!['valid', 'active'].includes(k.status)) return <Navigate to={`/ticket/${id}`} replace />;
  const l = k.live, on = k.status === 'active', until = on ? k.arrAt : k.depAt;
  return <div className="screen"><Map path={k.path} endMin={mins(on ? Date.now() : k.depAt, k.arrAt)} bus={l.bus} pad={[150, 70, 50, 70]} /><Head over back="/" right={<a className="nine" href="tel:999"><PhoneCall size={20} />999</a>} />
    <div className={'panel sheet' + (up ? ' up' : '')}><button className="grip" aria-label={up ? 'Show less' : 'Show more'} aria-expanded={up} onClick={() => setUp(!up)} onTouchStart={(e) => { y.current = e.touches[0].clientY; }} onTouchEnd={(e) => { const d = e.changedTouches[0].clientY - y.current; if (Math.abs(d) > 25) { e.preventDefault(); setUp(d < 0); } }} />
      {on ? <h2>{mins(Date.now(), until)} min to {k.to.name}</h2> : <Btn busy={busy} onClick={() => act(async () => { await api('POST', `/tickets/${id}/start`); t.reload(); })}>Start your Journey</Btn>}
      <p className={'livebar ' + l.source}><i />{status(l)}{!on && ` · Bus at ${k.from.name} ${time(until)}`}</p><BusCard flat no={k.busNo} via={k.via} /><Link className="row box msg" to={`/messages?ticket=${id}`}><MessageCircle size={20} fill="currentColor" /><span>Type a message for authority</span></Link>
      <div className="between"><span>Your Destination</span><Link to={`/journey/${id}/change`}>Add/Edit <Pencil size={16} fill="currentColor" /></Link></div><button className="between line-row" aria-expanded={list} onClick={() => { setList(!list); setUp(true); }}><span><MapPin size={20} className="blue" />{k.to.name}</span>{list ? <ArrowUp size={20} /> : <ArrowDown size={20} />}</button>
      {up && <>{list && <Stops l={l} from={k.from.id} to={k.to.id} />}<div className="between line-row"><span><Wallet size={20} />Pay via {PAY[k.pay?.provider]?.[0]}</span><b>{k.fare} TK</b></div><div className="between line-row"><b>Want to share this road?</b><button className="link" onClick={async () => { const m = await share('BD Bus', `Follow my bus ${k.busNo} to ${k.to.name}`, '/track/' + k.share); if (m) toast(m); }}>Share now <Share size={16} /></button></div>
        <div className="between line-row"><Link className="tid" to={`/ticket/${id}`}><small>TICKET ID</small>{k.code}</Link><button className="copy" onClick={() => toast(copy(k.code) ? 'Ticket ID copied' : k.code)}><Copy size={18} />COPY</button></div>{on && <button className="link" disabled={busy} onClick={() => act(async () => { await api('POST', `/tickets/${id}/finish`); nav('/thanks', { replace: true }); })}>I have got off the bus</button>}</>}</div></div>;
}
export function Change() {
  const { id } = useParams(), nav = useNavigate(), { toast } = useApp(), [act, busy] = useAct(), t = useLoad('/tickets/' + id), list = useLoad(`/tickets/${id}/change`), [word, setWord] = useState(''), [to, setTo] = useState(null), [pay, setPay] = useState(false), q = useLoad(to ? `/tickets/${id}/change?to=${to}` : null), { city } = useApp(), k = t.data;
  if (!k || !list.data) return <div className="page"><Head title="Change destination" /><Wait of={t.error ? t : list} back={`/journey/${id}`} /></div>;
  const send = (body) => act(async () => { await api('POST', `/tickets/${id}/change`, { ...body, to, extra: q.data.extra }); toast(`Your destination is now ${q.data.to.name}`); nav(`/journey/${id}`, { replace: true }); });
  if (pay) return <div className="page"><Head title="Payment" back={() => setPay(false)} /><p className="small center">New destination: {q.data.to.name}. You already paid {k.fare} tk.</p><Methods amount={q.data.extra} invoice={k.id} busy={busy} onPay={send} /></div>;
  if (to) return !q.data ? <div className="page"><Head back={() => setTo(null)} /><Wait of={q} /></div> : <div className="screen"><Map path={q.data.path} endMin={mins(k.depAt, q.data.arrAt)} pad={[150, 70, 50, 70]} /><Head over back={() => setTo(null)} /><div className="panel"><BusCard no={k.busNo} via={k.via}><span className="tk">{q.data.fare} tk</span></BusCard>
    <div className="paymode"><span>{q.data.extra ? 'Digital Payment' : 'Nothing more to pay'}</span>{q.data.extra > 0 && <b>+ {q.data.extra} tk</b>}</div><p className="small">{q.data.extra ? `You paid ${k.fare} tk, so only the difference is due. Only digital payments are accepted for a new destination.` : 'The fare is not refunded for a shorter trip.'}</p><Btn busy={busy} onClick={() => (q.data.extra ? setPay(true) : send({}))}>Confirm</Btn></div></div>;
  const found = list.data.filter((s) => match(city.stops.find((c) => c.id === s.id) || s, word));
  return <div className="screen"><Map path={k.path} bus={k.live.bus} pad={[330, 50, 40, 50]} /><Head over title="Plan your journey" /><div className="float top"><div className="where"><LocateFixed />{k.from.name}</div><label className="where on"><Search /><input autoFocus aria-label="New destination" placeholder={`${k.to.name} (where to instead?)`} value={word} onChange={(e) => setWord(e.target.value)} /></label>
    <div className="results">{found.map((s) => <button className="res" key={s.id} onClick={() => setTo(s.id)}><MapPin size={18} fill="currentColor" stroke="#fff" />{s.name}</button>)}{!found.length && <p className="res">Bus {k.busNo} has no such stop ahead.</p>}</div><Shortcuts onPick={(s) => (list.data.some((x) => x.id === s) ? setTo(s) : toast(`Bus ${k.busNo} does not go there from here`, true))} /></div></div>;
}
export function Thanks() {
  const nav = useNavigate(); useEffect(() => { const t = setTimeout(() => nav('/', { replace: true }), 5000); return () => clearTimeout(t); }, []);
  return <button className="thanks" onClick={() => nav('/', { replace: true })}><b>Thank<br />you for<br />being<br />with us</b><span>on this journey</span></button>;
}
export function Track() {
  const { share: s } = useParams(), t = useLoad('/track/' + s, 6000), k = t.data;
  if (!k) return <div className="page"><Head title="Shared trip" back="/" /><Wait of={t} /></div>;
  return <div className="screen"><Map path={k.path} bus={k.live.bus} endMin={mins(k.depAt, k.arrAt)} pad={[130, 70, 50, 70]} /><Head over title={`Bus ${k.busNo}`} back="/" /><div className="panel scroll"><Arc k={k} /><p className={'livebar ' + k.live.source}><i />{k.status === 'completed' ? 'This journey has ended' : status(k.live)}</p><Stops l={k.live} from={k.from.id} to={k.to.id} /></div></div>;
}
