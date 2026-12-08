import type { VercelRequest, VercelResponse } from '@vercel/node';
import { inspectRedirectChain } from './_resolver.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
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

  const urls = req.body?.urls || req.query?.urls;
  const urlsArray = Array.isArray(urls) ? urls : typeof urls === 'string' ? [urls] : null;

  if (!urlsArray) {
    return res.status(400).json({ error: 'urls must be an array or string' });
  }

  try {
    const results = [];
    const chunkSize = 20;
    for (let i = 0; i < urlsArray.length; i += chunkSize) {
      const chunk = urlsArray.slice(i, i + chunkSize);
      const chunkResults = await Promise.all(chunk.map(u => inspectRedirectChain(u)));
      results.push(...chunkResults);
    }

    return res.status(200).json({ results });
  } catch (error: any) {
    return res.status(500).json({ error: 'Failed to inspect redirect batch', details: error.message });
  }
}
