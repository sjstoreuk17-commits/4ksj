import { normalizeImageUrl } from '../lib/imageUtils';

export interface PosterGeneratorOptions {
  columns?: number;
  customTitle?: string;
  subtitle?: string;
  badgeType?: 'category' | 'time' | 'none';
  pageNumber?: number;
  totalPages?: number;
  pageLabel?: string;
}

export class PosterGenerator {
  static async generateCollage(
    items: (any)[], 
    type: 'movie' | 'series',
    onProgress?: (msg: string) => void,
    subtitle?: string,
    customTitle?: string,
    options?: PosterGeneratorOptions
  ): Promise<string> {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available');

    // CONFIGURATION
    const columns = options?.columns || 4; // Standard OTT grid width
    const rows = Math.ceil(items.length / columns);
    const posterWidth = 480; // Large fixed width for high quality
    const posterHeight = 720; // Exact 2:3 Ratio
    const padding = 20; // Minimal grid gap for "Edge-to-Edge" feel
    const horizontalMargin = 60;
    const verticalMarginTop = 220; // Space for Header
    const verticalMarginBottom = 100;

    // DYNAMIC CANVAS SCALING
    // We calculate height based on rows so posters NEVER shrink
    canvas.width = (posterWidth * columns) + (padding * (columns - 1)) + (horizontalMargin * 2);
    canvas.height = (posterHeight * rows) + (padding * (rows - 1)) + verticalMarginTop + verticalMarginBottom;

    // 1. BACKGROUND: Deep Cinema Navy
    const bgGradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bgGradient.addColorStop(0, '#020617'); 
    bgGradient.addColorStop(0.5, '#01040a'); 
    bgGradient.addColorStop(1, '#020617'); 
    ctx.fillStyle = bgGradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 2. HEADER: Clean & Minimal Headline
    ctx.fillStyle = 'rgba(255,255,255,0.02)';
    ctx.fillRect(0, 0, canvas.width, verticalMarginTop - 20);
    
    // Clean exact requested headlines without bulky subtitle/part clutter
    const headerTitle = customTitle || (type === 'series' 
      ? 'RECENTLY UPDATED WEB SERIES / EPISODES' 
      : 'RECENTLY ADDED MOVIES');
    
    // Dynamic font sizing based on length to prevent clipping
    const maxHeaderWidth = canvas.width - 120;
    let headerFontSize = 80;
    ctx.font = `bold ${headerFontSize}px "Inter", sans-serif`;
    while (ctx.measureText(headerTitle.toUpperCase()).width > maxHeaderWidth && headerFontSize > 36) {
      headerFontSize -= 4;
      ctx.font = `bold ${headerFontSize}px "Inter", sans-serif`;
    }

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.letterSpacing = headerFontSize > 60 ? '4px' : '2px';
    ctx.fillText(headerTitle.toUpperCase(), canvas.width / 2, (verticalMarginTop - 20) / 2);

    // Header Accent Line
    const accentGrad = ctx.createLinearGradient(canvas.width / 4, 0, (canvas.width * 3) / 4, 0);
    accentGrad.addColorStop(0, '#6366f1');
    accentGrad.addColorStop(0.5, '#00f0ff');
    accentGrad.addColorStop(1, '#6366f1');
    ctx.fillStyle = accentGrad; 
    ctx.fillRect(canvas.width / 4, verticalMarginTop - 35, canvas.width / 2, 5);

    // 3. RENDER POSTERS
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const col = i % columns;
        const row = Math.floor(i / columns);
        
        const x = horizontalMargin + col * (posterWidth + padding);
        const y = verticalMarginTop + row * (posterHeight + padding);
        
        // Robust Metadata Extraction
        const itemName = (item.name || item.title || item.stream_name || item.displayName || 'UNKNOWN_ITEM').toString().trim();
        const itemCategory = (item.category_name || item.genre || '').toString().trim();
        const rawUrl = normalizeImageUrl(item.cover || item.stream_icon || item.movie_image || item.icon || item.thumbnail || '');

        onProgress?.(`EXPORTING (${i + 1}/${items.length}): ${itemName.substring(0, 20)}...`);

        // 1. Poster Container (Skeleton)
        ctx.fillStyle = '#0f172a'; // Deep slate base
        this.roundRect(ctx, x, y, posterWidth, posterHeight, 15);
        ctx.fill();

        try {
            if (rawUrl && rawUrl.startsWith('http')) {
                // Primary Proxy: Weserv (Resized & CORS handled)
                const proxyUrl = `https://images.weserv.nl/?url=${encodeURIComponent(rawUrl)}&w=600&h=900&fit=cover&output=jpg&q=95`;
                
                let img: HTMLImageElement;
                try {
                    img = await this.loadImage(proxyUrl);
                } catch (e) {
                    // Fallback to direct URL or internal proxy if Weserv fails
                    onProgress?.(`IMAGE_RETRY: [${itemName.substring(0, 15)}]...`);
                    try {
                      img = await this.loadImage(`/api/image-proxy?url=${encodeURIComponent(rawUrl)}`);
                    } catch (e2) {
                      img = await this.loadImage(rawUrl);
                    }
                }

                // DRAW POSTER
                ctx.save();
                this.roundRect(ctx, x, y, posterWidth, posterHeight, 15);
                ctx.clip();
                ctx.drawImage(img, x, y, posterWidth, posterHeight);
                ctx.restore();
            } else {
                throw new Error('NO_VALID_URL');
            }
        } catch (err) {
            // Draw a subtle placeholder icon since image failed
            ctx.fillStyle = 'rgba(255,255,255,0.05)';
            ctx.textAlign = 'center';
            ctx.font = 'bold 80px "Inter"';
            ctx.fillText('🎬', x + posterWidth / 2, y + posterHeight / 2);
        }

        // 2. GRADIENT OVERLAY (Always applied for text readability)
        const overlayGrd = ctx.createLinearGradient(x, y + posterHeight * 0.4, x, y + posterHeight);
        overlayGrd.addColorStop(0, 'transparent');
        overlayGrd.addColorStop(0.7, 'rgba(0,0,0,0.85)');
        overlayGrd.addColorStop(1, 'rgba(0,0,0,1)');
        ctx.fillStyle = overlayGrd;
        ctx.fillRect(x, y + posterHeight * 0.4, posterWidth, posterHeight * 0.6);

        // 3. TEXT LAYERING (Always applied)
        ctx.textAlign = 'center';
        
        // --- CATEGORY / BADGE ---
        if (itemCategory) {
            ctx.save();
            ctx.font = '900 24px "Inter", sans-serif';
            ctx.fillStyle = '#00f0ff'; // Vibrant Neon Cyan
            ctx.shadowColor = 'rgba(0,0,0,1)';
            ctx.shadowBlur = 10;
            ctx.letterSpacing = '2px';
            this.wrapText(ctx, itemCategory.toUpperCase(), x + posterWidth / 2, y + posterHeight - 175, posterWidth - 60, 28, 1);
            ctx.restore();
        }

        // --- TITLE ---
        ctx.font = 'bold 36px "Inter", sans-serif';
        ctx.fillStyle = '#ffffff';
        
        const titleLines = this.getWrappedLines(ctx, itemName.toUpperCase(), posterWidth - 40);
        const titleLineHeight = 42;
        const maxTitleLines = 3; // 3 lines is usually plenty and looks cleaner
        const linesToDraw = titleLines.slice(0, maxTitleLines);
        
        // Centering logic: The base "center line" is at y + posterHeight - 80
        const totalTitleHeight = linesToDraw.length * titleLineHeight;
        const titleStartY = (y + posterHeight - 85) - (totalTitleHeight / 2) + (titleLineHeight / 2);

        linesToDraw.forEach((line, index) => {
            ctx.fillText(line, x + posterWidth / 2, titleStartY + index * titleLineHeight);
        });

        // 4. BORDER HIGHLIGHT
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1;
        this.roundRect(ctx, x, y, posterWidth, posterHeight, 15);
        ctx.stroke();
    }

    // 4. RENDER DISCRETE BOTTOM FOOTER / PAGE NUMBER
    const pageNumber = options?.pageNumber;
    const totalPages = options?.totalPages;
    const pageLabel = options?.pageLabel;

    let footerText = '';
    if (pageLabel) {
      footerText = pageLabel;
    } else if (pageNumber !== undefined) {
      if (totalPages !== undefined && totalPages > 1) {
        footerText = `PAGE ${pageNumber} / ${totalPages}`;
      } else if (totalPages === undefined || totalPages > 1) {
        footerText = `PART ${pageNumber}`;
      }
    }

    if (footerText) {
      ctx.save();
      const footerY = canvas.height - (verticalMarginBottom / 2);
      ctx.font = '600 22px "Inter", sans-serif';
      ctx.letterSpacing = '3px';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const textWidth = ctx.measureText(footerText).width;
      const pillPaddingX = 20;
      const pillHeight = 34;
      const pillWidth = textWidth + pillPaddingX * 2;
      const pillX = (canvas.width - pillWidth) / 2;
      const pillY = footerY - pillHeight / 2;

      // Small subtle container box
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      this.roundRect(ctx, pillX, pillY, pillWidth, pillHeight, 6);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      this.roundRect(ctx, pillX, pillY, pillWidth, pillHeight, 6);
      ctx.stroke();

      // Subtle, non-intrusive text
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(footerText, canvas.width / 2, footerY);
      ctx.restore();
    }

    try {
        return canvas.toDataURL('image/jpeg', 0.95);
    } catch (e) {
        onProgress?.("EXPORT_SECURITY_BLOCK: SOME_POSTERS_RESTRICTED");
        throw new Error("POSTER_SECURITY_CONSTRAINT: Some images have security restrictions that blocked the high-quality export. This usually happens with localized IPTV posters. Try selecting different items.");
    }
  }

  private static loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = url;
    });
  }

  private static roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  private static getWrappedLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const words = text.split(' ');
    const lines: string[] = [];
    let currentLine = '';

    for (let n = 0; n < words.length; n++) {
      let testLine = currentLine + words[n] + ' ';
      let metrics = ctx.measureText(testLine);
      if (metrics.width > maxWidth && n > 0) {
        lines.push(currentLine.trim());
        currentLine = words[n] + ' ';
      } else {
        currentLine = testLine;
      }
    }
    lines.push(currentLine.trim());
    return lines;
  }

  private static wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number = 2) {
    const lines = this.getWrappedLines(ctx, text, maxWidth);
    const linesToDraw = lines.slice(0, maxLines);
    
    linesToDraw.forEach((line, i) => {
        ctx.fillText(line, x, y + i * lineHeight);
    });
  }
}
