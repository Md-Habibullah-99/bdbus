import { useCallback, useEffect, useRef, useState, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import '@fontsource-variable/inter'; import './styles.css';
import { api, App, useApp, Wait, Btn } from './lib.jsx';
import * as Auth from './auth.jsx'; import * as P from './passenger.jsx'; import * as Acc from './account.jsx'; import Messages from './messages.jsx'; import { Driver, DriverUpdate } from './driver.jsx';
const Admin = lazy(() => import('./admin.jsx'));

function Root() {
  const [user, setUser] = useState(undefined), [providers, setProviders] = useState({}), [unread, setUnread] = useState(0), [city, setCity] = useState(null), [msg, setMsg] = useState(null), [here, setHere] = useState(null), [fail, setFail] = useState(null), timer = useRef();
  const toast = useCallback((text, bad) => { clearTimeout(timer.current); setMsg({ text, bad }); timer.current = setTimeout(() => setMsg(null), 4500); }, []);
  const load = useCallback(async () => {
    setFail(null);
    try { const [m, c] = await Promise.all([api('GET', '/me'), api('GET', '/stops'), new Promise((r) => setTimeout(r, 700))]); setProviders(m.providers); setUnread(m.unread); setCity(c); setUser(m.user); } catch (e) { setFail(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!user) return; const t = setInterval(() => api('GET', '/me').then((m) => { setUnread(m.unread); if (!m.user) setUser(null); }).catch(() => {}), 20000); return () => clearInterval(t); }, [user]);
  // 'ask' until we know; then a position, or 'off' (refused) or 'far' (outside the Dhaka area).
  const locate = useCallback(() => {
    if (!navigator.geolocation) return setHere('off');
    navigator.geolocation.getCurrentPosition(({ coords: c }) => setHere(c.latitude > 23.4 && c.latitude < 24.3 && c.longitude > 90 && c.longitude < 90.9 ? { lat: c.latitude, lng: c.longitude } : 'far'), () => setHere('off'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }, []);
  if (user === undefined) return <div className="phone splash"><img src="/img/bus-white.png" alt="" /><h1>BD BUS</h1>{fail && <><p>{fail}</p><Btn soft onClick={load}>Try again</Btn></>}</div>;
  return <App.Provider value={{ user, setUser, providers, unread, setUnread, city, setCity, toast, here, locate }}><Pages />{msg && <div className={'toast' + (msg.bad ? ' bad' : '')} role={msg.bad ? 'alert' : 'status'}>{msg.text}</div>}</App.Provider>;
}
const In = ({ role, children }) => {
  const { user } = useApp(), at = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ to: at.pathname + at.search }} />;
  if (role === 'member' ? user.role === 'guest' : role && role !== user.role && !(role === 'rider' && ['guest', 'passenger'].includes(user.role))) return <Navigate to="/" replace />;
  return children;
};
function Pages() {
  const { user } = useApp(), r = (path, el, role) => <Route path={path} element={<In role={role}>{el}</In>} />;
  return <Suspense fallback={<Wait />}><Routes>
    <Route path="/admin/*" element={<In role="admin"><Admin /></In>} />
    <Route path="*" element={<div className="phone"><Routes>
      <Route path="/login" element={user && user.role !== 'guest' ? <Navigate to="/" replace /> : <Auth.Login />} /><Route path="/signup" element={<Auth.SignUp />} /><Route path="/forgot" element={<Auth.Forgot />} /><Route path="/legal/:doc" element={<Auth.Legal />} />
      <Route path="/track/:share" element={<P.Track />} />
      <Route path="/" element={!user ? <Navigate to="/login" replace /> : user.role === 'admin' ? <Navigate to="/admin" replace /> : user.role === 'driver' ? <Driver /> : <P.Home />} />
      {r('/near', <P.Near />, 'rider')}{r('/plan', <P.Plan />, 'rider')}{r('/bus', <P.Bus />, 'rider')}{r('/pay/:id', <P.Pay />, 'rider')}{r('/ticket/:id', <P.Ticket />, 'rider')}{r('/journey/:id', <P.Journey />, 'rider')}{r('/journey/:id/change', <P.Change />, 'rider')}{r('/thanks', <P.Thanks />, 'rider')}
      {r('/messages', <Messages />)}{r('/notifications', <Acc.Notifications />)}{r('/help', <Acc.Help />)}
      {r('/update', <DriverUpdate />, 'driver')}
      {r('/account', <Acc.Account />, 'member')}{r('/profile', <Acc.Profile />, 'member')}{r('/password', <Acc.Password />, 'member')}{r('/history', <Acc.History />, 'rider')}
      {r('/payments', <Acc.Payments />, 'passenger')}{r('/payments/history', <Acc.PaymentHistory />, 'passenger')}{r('/payments/manage', <Acc.Manage />, 'passenger')}{r('/payments/add', <Acc.AddMethod />, 'passenger')}{r('/addresses', <Acc.Addresses />, 'passenger')}{r('/addresses/set', <Acc.SetAddress />, 'passenger')}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes></div>} />
  </Routes></Suspense>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><Root /></BrowserRouter>);
