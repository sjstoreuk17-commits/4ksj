import type { VercelRequest, VercelResponse } from '@vercel/node';
import { resolve302Url } from './_resolver.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const targetUrl = (req.query.url || (req.body && req.body.url)) as string;

  if (!targetUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  try {
    const resolved = await resolve302Url(targetUrl);
    return res.status(200).json({ resolvedUrl: resolved, originalUrl: targetUrl });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to resolve direct URL', details: error.message });
  }
}
