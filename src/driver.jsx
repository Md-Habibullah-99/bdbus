import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, UserRound, ArrowUp, ArrowDown, ArrowLeftRight, TicketCheck, Camera } from 'lucide-react';
import Map from './Map.jsx';
import { api, useApp, useLoad, useAct, Head, Btn, Field, Wait, Sure, time } from './lib.jsx';

export function Driver() {
  const { unread, toast } = useApp(), t = useLoad('/driver', 8000), d = t.data, [act, busy] = useAct(), [dir, setDir] = useState(null), [open, setOpen] = useState(null), [end, setEnd] = useState(false), [gps, setGps] = useState(null), trip = d?.trip;
  useEffect(() => {
    if (!trip?.id) return setGps(null); if (!navigator.geolocation) return setGps('off'); let last = 0;
    const w = navigator.geolocation.watchPosition(({ coords: c }) => { if (Date.now() - last < 8000) return; last = Date.now(); api('POST', '/driver/location', { lat: c.latitude, lng: c.longitude }).then((r) => setGps(r.used ? 'on' : 'far')).catch(() => {}); }, () => setGps('off'), { enableHighAccuracy: true, maximumAge: 5000 }); return () => navigator.geolocation.clearWatch(w);
  }, [trip?.id]);
  const top = <header className="head over"><Link className="icon" to="/notifications" aria-label="Notifications"><Bell />{unread > 0 && <i className="badge" />}</Link><h1>{d ? `${d.busNo} No. Bus` : 'BD Bus'}</h1><Link className="icon" to="/account" aria-label="Account"><UserRound /></Link></header>;
  if (!d) return <div className="page">{top}<Wait of={t} /></div>;
  const way = trip ? trip.dir : dir ?? d.nextDir, path = d.paths[way], total = path.at(-1).min, left = trip ? Math.max(1, Math.round((trip.live.stops.at(-1).eta - Date.now()) / 60000)) : total, flip = (x) => setOpen(open === x ? null : x);
  return <div className="screen"><Map path={path.map(({ name, lat, lng }) => ({ name, lat, lng }))} endMin={left} bus={trip?.live.bus} pad={[130, 70, 50, 70]} />{top}
    <div className="panel driver">{trip && <p className={'livebar ' + (gps === 'on' ? 'gps' : 'driver')}><i />{gps === 'on' ? 'Sharing your live position' : gps === 'far' ? 'You are far from the route, so the position is estimated' : gps === 'off' ? 'Location is off, so the position is estimated' : 'Trip running'}{trip.live.delay > 2 && ` · ${trip.live.delay} min late`}</p>}
      {!trip && <button className="between line-row" onClick={() => setDir(1 - way)}><span>{path[0].name} to {path.at(-1).name}</span><span className="blue"><ArrowLeftRight size={18} />Turn around</span></button>}
      {trip ? <Btn className="stop" busy={busy} onClick={() => setEnd(true)}>End trip</Btn> : <Btn busy={busy} onClick={() => act(async () => { t.set(await api('POST', '/driver/start', { dir: way })); toast('Trip started. Drive safely!'); })}>Start</Btn>}
      {trip && <button className="box open" aria-expanded={open === 'riders'} onClick={() => flip('riders')}><TicketCheck size={20} />Tickets ({d.riders.length}){open === 'riders' ? <ArrowDown size={20} /> : <ArrowUp size={20} />}</button>}{open === 'riders' && trip && <Riders d={d} reload={t.reload} />}
      <div className="two"><button className="box open" aria-expanded={open === 'route'} onClick={() => flip('route')}>Bus Route{open === 'route' ? <ArrowDown size={20} /> : <ArrowUp size={20} />}</button><Link className="box open" to="/update" onClick={(e) => { if (!trip) { e.preventDefault(); toast('Start the trip first', true); } }}>UPDATE<ArrowUp size={20} /></Link></div>
      {open === 'route' && <ol className="line">{(trip ? trip.live.stops : path.map((s) => ({ ...s, eta: Date.now() + s.min * 60000 }))).map((s) => <li key={s.id} className={s.passed ? 'past' : ''}><time>{time(s.eta)}</time><i /><span>{s.name}</span></li>)}</ol>}</div>
    {end && <Sure text="End this trip?" yes="Yes, end trip" busy={busy} onNo={() => setEnd(false)} onYes={() => act(async () => { t.set(await api('POST', '/driver/end')); setEnd(false); setOpen(null); setDir(null); })} />}</div>;
}
function Riders({ d, reload }) {
  const [code, setCode] = useState(''), [r, setR] = useState(null), [scan, setScan] = useState(false), [act, busy] = useAct();
  const check = (c, collect) => act(async () => { setR(null); setR(await api('POST', '/driver/check', { code: c, collect })); setCode(''); reload(); });
  const T = r && { ok: ['Good ticket', 'good'], repeat: ['Already checked before', 'warn'], unpaid: [`Not paid. Collect ${r.ticket.fare} tk`, 'warn'], expired: ['Expired ticket', 'badc'], completed: ['Already used', 'badc'], cancelled: ['Cancelled ticket', 'badc'], pending: ['Not paid', 'badc'] }[r.result];
  return <div className="riders"><form className="checkform" onSubmit={(e) => { e.preventDefault(); check(code); }}><input className="box" inputMode="numeric" aria-label="Ticket ID" placeholder="Ticket ID" value={code} onChange={(e) => setCode(e.target.value)} /><button className="btn" disabled={busy || code.replace(/\D/g, '').length !== 9}>Check</button><button type="button" className="btn soft" aria-label="Scan QR code" onClick={() => setScan(!scan)}><Camera size={20} /></button></form>
    {scan && <Scan onCode={(c) => { setScan(false); check(c); }} />}{r && <div className={'verdict ' + T[1]} role="status"><b>{T[0]}</b><span>{r.name} · {r.ticket.from.name} to {r.ticket.to.name}{r.ticket.student ? ' · Student fare, check ID' : ''}</span>{r.result === 'unpaid' && <Btn busy={busy} onClick={() => check(r.ticket.code, true)}>Cash received</Btn>}</div>}
    <ul>{d.riders.map((k) => <li key={k.id}><span><b>{k.name}</b><small>{k.from.name} to {k.to.name}</small></span><small>{k.checkedAt ? 'Checked' : k.status === 'reserved' ? `Cash ${k.fare} tk` : 'Paid'}</small></li>)}{!d.riders.length && <li>No tickets on this trip yet.</li>}</ul></div>;
}
function Scan({ onCode }) {
  const v = useRef(), done = useRef(false), [err, setErr] = useState('');
  useEffect(() => {
    let stream, raf, off = false; const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    (async () => {
      try {
        const [{ default: jsQR }, s] = await Promise.all([import('jsqr'), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })]); stream = s; if (off) return s.getTracks().forEach((t) => t.stop()); v.current.srcObject = s; await v.current.play();
        const tick = () => { if (off || done.current) return; const e = v.current; if (e?.videoWidth) { c.width = 480; c.height = Math.round(480 * e.videoHeight / e.videoWidth); x.drawImage(e, 0, 0, c.width, c.height); const m = jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data.match(/^BDBUS:(\d{9})$/); if (m) { done.current = true; return onCode(m[1]); } } raf = setTimeout(tick, 150); }; tick();
      } catch { if (!off) setErr('The camera is not available. Type the ticket ID instead.'); }
    })(); return () => { off = true; clearTimeout(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return err ? <p className="small">{err}</p> : <video className="scan" ref={v} muted playsInline aria-label="Camera view" />;
}
const TYPES = ['Tire punctured', 'Engine breakdown', 'Traffic jam', 'Got an accident', 'Empty fuel', 'Taking oil', 'Other reason'];
export function DriverUpdate() {
  const nav = useNavigate(), { toast } = useApp(), [act, busy] = useAct(), [type, setType] = useState(TYPES[0]), [note, setNote] = useState(''), [delay, setDelay] = useState(10);
  return <form className="page" onSubmit={(e) => { e.preventDefault(); act(async () => { await api('POST', '/driver/update', { type, note, delay }); toast('Passengers and the authority were told'); nav('/', { replace: true }); }); }}><Head title="Send Update" back="/" /><div className="stack update" role="radiogroup" aria-label="What happened">{TYPES.map((x) => <button type="button" role="radio" aria-checked={x === type} key={x} className={'row box' + (x === type ? ' sel' : '')} onClick={() => setType(x)}>{x}</button>)}</div>
    {type === 'Other reason' && <Field label="What happened?" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} required />}<p className="small">Expected delay</p><div className="chips" role="radiogroup" aria-label="Expected delay">{[0, 5, 10, 20, 30, 60].map((n) => <button type="button" role="radio" aria-checked={n === delay} key={n} className={n === delay ? 'on' : ''} onClick={() => setDelay(n)}>{n ? `${n} min` : 'None'}</button>)}</div><div className="grow" /><Btn type="submit" busy={busy}>Submit</Btn></form>;
}
