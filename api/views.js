// One serverless function for several read-mostly views, so the deployment stays within Vercel Hobby's limit of 12 functions.
// The public paths stay the same: vercel.json rewrites /api/analytics, /api/accounts and /api/readiness here with ?view=...
//   /api/analytics  -> _view-analytics.js   (phase 6)
//   /api/accounts   -> _view-accounts.js    (phase 7)
//   /api/readiness  -> _view-readiness.js   (phase 8)
//   /api/payload    -> _view-payload.js     (trips and tonnes from the weight sensor)
//   /api/drivers    -> _view-drivers.js     (drivers and their scores)
//   /api/share      -> _view-share.js       (tracking links)
//   /api/equipment  -> _view-equipment.js   (equipment use per day)
//   /api/trips      -> _view-trips.js       trip plans against what happened (item 13)
//   /api/fuel       -> _view-fuel.js        (refuels and suspected drains per day, item 11)
//   /api/keys       -> _view-apikeys.js     keys of the customer API (item 9)
//   /api/v1/<what>  -> _view-apikeys.js     the read-only customer API itself, ?view=v1&r=<what>
//   /api/alertrules -> _view-alertrules.js  the company's alert rules, judged round the clock (api/_rules.js)
import analytics from './_view-analytics.js';
import accounts from './_view-accounts.js';
import readiness from './_view-readiness.js';
import payload from './_view-payload.js';
import drivers from './_view-drivers.js';
import share from './_view-share.js';
import equipment from './_view-equipment.js';
import trips from './_view-trips.js';
import fuel from './_view-fuel.js';
import { keys, v1 } from './_view-apikeys.js';
import alertrules from './_view-alertrules.js';

const VIEWS = { analytics, accounts, readiness, payload, drivers, share, equipment, trips, fuel, keys, v1, alertrules };

export default async function handler(req, res) {
  const path = (req.url || '').split('?')[0], v1Path = path.match(/^\/api\/v1\/([a-z]+)$/);
  req.query ||= {};
  if (!req.query.view && v1Path) { req.query.view = 'v1'; req.query.r = v1Path[1]; } // the local server; Vercel rewrites to ?view=v1&r=
  const name = String(req.query.view || path.split('/').pop());
  if (!Object.hasOwn(VIEWS, name)) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).json({ error: 'Not found' }); }
  delete req.query.view; // the view's own parameters only
  return VIEWS[name](req, res);
}
