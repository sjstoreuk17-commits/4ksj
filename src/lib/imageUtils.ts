/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';

/**
 * Normalizes IPTV image/poster/cover URLs:
 * 1. Upgrades http:// to https://
 * 2. Removes custom ports (e.g. :2052, :8080, :2082, :80, etc.) from image URLs
 * 3. Resolves relative image paths against the current server base URL
 * 4. Aligns the image host with the logged-in server domain when matching
 */
export function normalizeImageUrl(
  url: string | undefined | null,
  baseServerUrl?: string
): string {
  if (!url || typeof url !== 'string') return '';
  let clean = url.trim();
  if (!clean || clean === 'null' || clean === 'undefined') return '';

  // Base64 data URL
  if (clean.startsWith('data:')) return clean;

  // Handle double slash URLs e.g. //domain.com/path
  if (clean.startsWith('//')) {
    clean = 'https:' + clean;
  }

  // Determine fallback base server domain if provided
  let serverHost = '';
  let serverProtocol = 'https:';
  if (baseServerUrl) {
    try {
      const sUrl = new URL(baseServerUrl.startsWith('http') ? baseServerUrl : `https://${baseServerUrl}`);
      serverHost = sUrl.hostname;
      serverProtocol = 'https:'; // always enforce https for secure app
    } catch (e) {
      // ignore
    }
  }

  // If it's a relative path e.g. /images/xxx.jpg or images/xxx.jpg
  if (clean.startsWith('/') || (!clean.startsWith('http://') && !clean.startsWith('https://') && !clean.includes('://'))) {
    if (clean.startsWith('/')) {
      if (serverHost) {
        return `https://${serverHost}${clean}`;
      }
      return clean;
    }
    // Might be hostname without protocol, e.g. "vplay.site:2052/images/..."
    clean = 'https://' + clean;
  }

  try {
    const parsed = new URL(clean);

    // Force HTTPS protocol
    parsed.protocol = 'https:';

    // Remove any port (such as 2052, 8080, 80, 2082, 2086, etc.)
    parsed.port = '';

    // If serverHost is known and image domain matches server domain (or image has port), ensure clean hostname
    if (serverHost && parsed.hostname.toLowerCase() === serverHost.toLowerCase()) {
      parsed.host = serverHost;
      parsed.hostname = serverHost;
      parsed.port = '';
    }

    return parsed.toString();
  } catch (err) {
    // Regex fallback if URL constructor fails
    let res = clean.replace(/^http:\/\//i, 'https://');
    // Remove :port from domain e.g. https://vplay.site:2052/path -> https://vplay.site/path
    res = res.replace(/^(https?:\/\/[^\/:]+)(?::\d+)(\/.*)?$/i, '$1$2');
    return res;
  }
}

/**
 * Returns proxy URL for fallback if direct image loading fails
 */
export function getImageProxyUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  const normalized = normalizeImageUrl(rawUrl);
  return `/api/image-proxy?url=${encodeURIComponent(normalized)}`;
}

/**
 * Handles image loading error on <img> tags by retrying with backend proxy or weserv
 */
export function handleImageFallbackError(e: React.SyntheticEvent<HTMLImageElement, Event>, originalUrl?: string) {
  const target = e.currentTarget;
  const currentSrc = target.src;

  // Prevent infinite retry loops
  if (target.dataset.fallbackStage === '2') {
    // Both direct and proxies failed, show fallback UI by hiding broken image
    target.style.display = 'none';
    if (target.parentElement) {
      const placeholder = target.parentElement.querySelector('.image-fallback-placeholder');
      if (placeholder) {
        (placeholder as HTMLElement).style.display = 'flex';
      }
    }
    return;
  }

  if (!target.dataset.fallbackStage) {
    // Stage 1: Try our local /api/image-proxy
    target.dataset.fallbackStage = '1';
    const cleanUrl = originalUrl || currentSrc;
    target.src = `/api/image-proxy?url=${encodeURIComponent(cleanUrl)}`;
  } else if (target.dataset.fallbackStage === '1') {
    // Stage 2: Try images.weserv.nl proxy
    target.dataset.fallbackStage = '2';
    const cleanUrl = originalUrl || currentSrc;
    target.src = `https://images.weserv.nl/?url=${encodeURIComponent(cleanUrl)}&w=600&fit=cover&output=jpg`;
  }
}
