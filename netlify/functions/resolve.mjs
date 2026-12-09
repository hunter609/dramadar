// Netlify Function (v2): reads captions of links the browser can't fetch (Facebook,
// Instagram, X…). Responses are cached on Netlify's CDN (see src/server/http.mjs).
import { handleResolve } from '../../src/server/resolve-handler.mjs';

export default async (req, context) => handleResolve(req, { ip: context?.ip });

export const config = {
  path: '/api/resolve',
  method: ['GET'],
  // Enforced at Netlify's edge; cached CDN hits don't count. Must stay a literal.
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
