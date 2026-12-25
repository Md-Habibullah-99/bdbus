import { get, run } from './db.js';
import { cookie, token, normEmail } from './auth.js';

// Buttons work once GOOGLE_CLIENT_ID/SECRET or FACEBOOK_CLIENT_ID/SECRET and PUBLIC_URL are set.
const CFG = {
  google: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', me: 'https://openidconnect.googleapis.com/v1/userinfo', scope: 'openid email profile' },
  facebook: { auth: 'https://www.facebook.com/dialog/oauth', token: 'https://graph.facebook.com/oauth/access_token', me: 'https://graph.facebook.com/me?fields=id,name,email', scope: 'public_profile,email' },
};
const env = (p, k) => process.env[`${p.toUpperCase()}_${k}`];
const ready = (p) => !!(CFG[p] && env(p, 'CLIENT_ID') && env(p, 'CLIENT_SECRET') && process.env.PUBLIC_URL);
export const providers = () => Object.fromEntries(Object.keys(CFG).map((p) => [p, ready(p)]));
const back = (p) => `${process.env.PUBLIC_URL.replace(/\/$/, '')}/auth/${p}/callback`;

export function oauth(app, signIn) {
  app.get('/auth/:p', (req, res) => {
    const { p } = req.params; if (!ready(p)) return res.redirect('/login?oauth=off');
    const state = token(); res.cookie('oauth', state, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 6e5 });
    res.redirect(`${CFG[p].auth}?${new URLSearchParams({ client_id: env(p, 'CLIENT_ID'), redirect_uri: back(p), response_type: 'code', scope: CFG[p].scope, state })}`);
  });
  app.get('/auth/:p/callback', async (req, res) => {
    const { p } = req.params, state = cookie(req, 'oauth'); res.clearCookie('oauth');
    try {
      if (!ready(p) || !state || state !== req.query.state || !req.query.code) throw new Error('bad state');
      const t = await (await fetch(CFG[p].token, { method: 'POST', body: new URLSearchParams({ client_id: env(p, 'CLIENT_ID'), client_secret: env(p, 'CLIENT_SECRET'), redirect_uri: back(p), grant_type: 'authorization_code', code: String(req.query.code) }), signal: AbortSignal.timeout(8000) })).json();
      const u = await (await fetch(CFG[p].me, { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(8000) })).json();
      const pid = String(u.sub || u.id || ''); if (!pid) throw new Error('no profile');
      let user = get(`SELECT * FROM users WHERE ${p}_id=?`, pid);
      if (!user) {
        // Never attach to an existing account by email alone: our own emails are not verified.
        const email = normEmail(u.email), taken = email && get('SELECT 1 FROM users WHERE email=?', email);
        const id = run(`INSERT INTO users(name,email,${p}_id,created) VALUES(?,?,?,?)`, String(u.name || 'Passenger').slice(0, 80), taken ? null : email, pid, Date.now()).lastInsertRowid;
        user = get('SELECT * FROM users WHERE id=?', id);
      }
      signIn(req, res, user); res.redirect('/');
    } catch (e) { console.error('oauth', p, e.message); res.redirect('/login?oauth=failed'); }
  });
}
