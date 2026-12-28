// One serverless function for several read-mostly views, so the deployment stays within Vercel Hobby's limit of 12 functions.
// The public paths stay the same: vercel.json rewrites /api/analytics, /api/accounts and /api/readiness here with ?view=...
//   /api/analytics  -> _view-analytics.js   (phase 6)
//   /api/accounts   -> _view-accounts.js    (phase 7)
//   /api/readiness  -> _view-readiness.js   (phase 8)
//   /api/equipment  -> _view-equipment.js   (equipment use per day)
import analytics from './_view-analytics.js';
import accounts from './_view-accounts.js';
import readiness from './_view-readiness.js';
import equipment from './_view-equipment.js';

const VIEWS = { analytics, accounts, readiness, equipment };

export default async function handler(req, res) {
  const name = String(req.query?.view || (req.url || '').split('?')[0].split('/').pop());
  if (!Object.hasOwn(VIEWS, name)) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).json({ error: 'Not found' }); }
  delete req.query.view; // the view's own parameters only
  return VIEWS[name](req, res);
}
