// Netlify Function (v2). Logic lives in src/server/ so it is unit-tested and runs in the
// local dev server without Netlify CLI. Fallback endpoint: the web app normally searches
// directly from the browser.
import { handleFind } from '../../src/server/find-handler.mjs';

export default async (req, context) => handleFind(req, { ip: context?.ip });

export const config = {
  path: '/api/find',
  method: ['GET', 'POST'],
  // Enforced at Netlify's edge: blocked requests never invoke (or bill) the function.
  // Must stay a literal: Netlify parses this object statically.
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
