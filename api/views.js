// One serverless function for several read-mostly views, so the deployment stays within Vercel Hobby's limit of 12 functions.
// The public paths stay the same: vercel.json rewrites /api/analytics and /api/accounts here with ?view=...
//   /api/analytics  -> _view-analytics.js   (phase 6)
//   /api/accounts   -> _view-accounts.js    (phase 7)
import analytics from './_view-analytics.js';
import accounts from './_view-accounts.js';

const VIEWS = { analytics, accounts };

export default async function handler(req, res) {
  const name = String(req.query?.view || (req.url || '').split('?')[0].split('/').pop());
  if (!Object.hasOwn(VIEWS, name)) { res.setHeader('Cache-Control', 'no-store'); return res.status(404).json({ error: 'Not found' }); }
  delete req.query.view; // the view's own parameters only
  return VIEWS[name](req, res);
}
