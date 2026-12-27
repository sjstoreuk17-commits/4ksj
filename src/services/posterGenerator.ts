import { normalizeImageUrl } from '../lib/imageUtils';
import dragonHeaderBgUrl from '../assets/images/dragon_vip_header_bg_1798314919268.jpg';
import dragonEmblemUrl from '../assets/images/dragon_vip_emblem_1798314918795.jpg';
import dragonBgTextureUrl from '../assets/images/dragon_vip_bg_texture_1798314920960.jpg';

export type PosterTheme = 'default' | 'dragon';

export interface PosterGeneratorOptions {
  columns?: number;
  customTitle?: string;
  subtitle?: string;
  badgeType?: 'category' | 'time' | 'none';
  pageNumber?: number;
  totalPages?: number;
  pageLabel?: string;
  theme?: PosterTheme;
  brandName?: string;
}

interface DragonAssets {
  headerBg: HTMLImageElement | null;
  emblem: HTMLImageElement | null;
  bgTexture: HTMLImageElement | null;
}

export class PosterGenerator {
  private static dragonAssetsCache: DragonAssets | null = null;

  static async generateCollage(
    items: any[],
    type: 'movie' | 'series',
    onProgress?: (msg: string) => void,
    subtitle?: string,
    customTitle?: string,
    options?: PosterGeneratorOptions
  ): Promise<string> {
    if (options?.theme === 'dragon') {
      return this.generateDragonCollage(items, type, onProgress, subtitle, customTitle, options);
    }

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

    const headerTitle = customTitle || options?.customTitle || (type === 'series'
      ? 'RECENTLY UPDATED WEB SERIES / EPISODES'
      : 'RECENTLY ADDED MOVIES');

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

      const itemName = (item.name || item.title || item.stream_name || item.displayName || 'UNKNOWN_ITEM').toString().trim();
      const itemCategory = (item.category_name || item.genre || '').toString().trim();
      const rawUrl = normalizeImageUrl(item.cover || item.stream_icon || item.movie_image || item.icon || item.thumbnail || '');

      onProgress?.(`EXPORTING (${i + 1}/${items.length}): ${itemName.substring(0, 20)}...`);

      ctx.fillStyle = '#0f172a';
      this.roundRect(ctx, x, y, posterWidth, posterHeight, 15);
      ctx.fill();

      try {
        const img = await this.loadPosterArtwork(rawUrl, itemName, onProgress);
        ctx.save();
        this.roundRect(ctx, x, y, posterWidth, posterHeight, 15);
        ctx.clip();
        this.drawImageCover(ctx, img, x, y, posterWidth, posterHeight);
        ctx.restore();
      } catch {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.textAlign = 'center';
        ctx.font = 'bold 80px "Inter", sans-serif';
        ctx.fillText('🎬', x + posterWidth / 2, y + posterHeight / 2);
      }

      // GRADIENT OVERLAY
      const overlayGrd = ctx.createLinearGradient(x, y + posterHeight * 0.4, x, y + posterHeight);
      overlayGrd.addColorStop(0, 'transparent');
      overlayGrd.addColorStop(0.7, 'rgba(0,0,0,0.85)');
      overlayGrd.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = overlayGrd;
      ctx.fillRect(x, y + posterHeight * 0.4, posterWidth, posterHeight * 0.6);

      ctx.textAlign = 'center';

      // CATEGORY
      if (itemCategory) {
        ctx.save();
        ctx.font = '900 24px "Inter", sans-serif';
        ctx.fillStyle = '#00f0ff';
        ctx.shadowColor = 'rgba(0,0,0,1)';
        ctx.shadowBlur = 10;
        ctx.letterSpacing = '2px';
        this.wrapText(ctx, itemCategory.toUpperCase(), x + posterWidth / 2, y + posterHeight - 175, posterWidth - 60, 28, 1);
        ctx.restore();
      }

      // TITLE
      ctx.font = 'bold 36px "Inter", sans-serif';
      ctx.fillStyle = '#ffffff';
      const titleLines = this.getWrappedLines(ctx, itemName.toUpperCase(), posterWidth - 40);
      const titleLineHeight = 42;
      const linesToDraw = titleLines.slice(0, 3);
      const totalTitleHeight = linesToDraw.length * titleLineHeight;
      const titleStartY = (y + posterHeight - 85) - (totalTitleHeight / 2) + (titleLineHeight / 2);
      linesToDraw.forEach((line, index) => {
        ctx.fillText(line, x + posterWidth / 2, titleStartY + index * titleLineHeight);
      });

      // BORDER HIGHLIGHT
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      this.roundRect(ctx, x, y, posterWidth, posterHeight, 15);
      ctx.stroke();
    }

    // 4. FOOTER / PAGE NUMBER
    const footerText = this.resolveFooterText(options);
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

      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      this.roundRect(ctx, pillX, pillY, pillWidth, pillHeight, 6);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      this.roundRect(ctx, pillX, pillY, pillWidth, pillHeight, 6);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillText(footerText, canvas.width / 2, footerY);
      ctx.restore();
    }

    try {
      return canvas.toDataURL('image/jpeg', 0.95);
    } catch {
      onProgress?.('EXPORT_SECURITY_BLOCK: SOME_POSTERS_RESTRICTED');
      throw new Error('POSTER_SECURITY_CONSTRAINT: Some images have security restrictions that blocked the high-quality export. This usually happens with localized IPTV posters. Try selecting different items.');
    }
  }

  /**
   * VIP DRAGON 4K OTT LUXURY EDITION
   * Renders obsidian dragon-scale backdrop, symmetrical molten-gold dragon banner,
   * sculpted 24k gold dragon crest emblem, beveled gold-and-crimson frames on every
   * single poster card, 4K crest tag, and royal corner filigree ornaments.
   */
  private static async generateDragonCollage(
    items: any[],
    type: 'movie' | 'series',
    onProgress?: (msg: string) => void,
    subtitle?: string,
    customTitle?: string,
    options?: PosterGeneratorOptions
  ): Promise<string> {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available');

    onProgress?.('LOADING VIP DRAGON 4K OTT ASSETS...');
    const [dragonAssets] = await Promise.all([
      this.loadDragonAssets(),
      this.waitForFonts(1500)
    ]);

    const columns = options?.columns || 4;
    const rows = Math.max(1, Math.ceil(items.length / columns));
    const posterWidth = 480;
    const posterHeight = 720;
    const padding = 30;
    const horizontalMargin = 76;
    const verticalMarginTop = 410;
    const verticalMarginBottom = 148;

    const brandLabel = (options?.brandName || 'DRAGON').trim().toUpperCase() || 'DRAGON';
    const headerTitle = (
      customTitle ||
      options?.customTitle ||
      (type === 'series' ? 'RECENTLY UPDATED WEB SERIES & EPISODES' : 'RECENTLY ADDED MOVIES')
    ).toUpperCase();
    const headerSubtitle = (subtitle || options?.subtitle || '').trim().toUpperCase();

    canvas.width = (posterWidth * columns) + (padding * (columns - 1)) + (horizontalMargin * 2);
    canvas.height = (posterHeight * rows) + (padding * (rows - 1)) + verticalMarginTop + verticalMarginBottom;

    const W = canvas.width;
    const H = canvas.height;

    // 1. DEEP OBSIDIAN BASE + DRAGON-SCALE TEXTURE
    ctx.fillStyle = '#070606';
    ctx.fillRect(0, 0, W, H);

    if (dragonAssets.bgTexture) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      const texW = 680;
      const texH = Math.round(texW * (dragonAssets.bgTexture.naturalHeight / Math.max(1, dragonAssets.bgTexture.naturalWidth)));
      for (let ty = 0; ty < H; ty += texH) {
        for (let tx = 0; tx < W; tx += texW) {
          ctx.drawImage(dragonAssets.bgTexture, tx, ty, texW, texH);
        }
      }
      ctx.restore();
    }

    // Warm obsidian + deep ruby ambient glow vignette so center pops
    const radialTop = ctx.createRadialGradient(W / 2, 180, 60, W / 2, 240, W * 0.72);
    radialTop.addColorStop(0, 'rgba(180, 35, 24, 0.24)');
    radialTop.addColorStop(0.5, 'rgba(120, 74, 18, 0.08)');
    radialTop.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = radialTop;
    ctx.fillRect(0, 0, W, Math.min(H, 920));

    const radialBot = ctx.createRadialGradient(W / 2, H - 120, 40, W / 2, H - 120, W * 0.65);
    radialBot.addColorStop(0, 'rgba(160, 108, 28, 0.14)');
    radialBot.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = radialBot;
    ctx.fillRect(0, Math.max(0, H - 620), W, 620);

    // Side vignette shading
    const edgeVignette = ctx.createLinearGradient(0, 0, W, 0);
    edgeVignette.addColorStop(0, 'rgba(0,0,0,0.68)');
    edgeVignette.addColorStop(0.08, 'rgba(0,0,0,0.12)');
    edgeVignette.addColorStop(0.5, 'rgba(0,0,0,0)');
    edgeVignette.addColorStop(0.92, 'rgba(0,0,0,0.12)');
    edgeVignette.addColorStop(1, 'rgba(0,0,0,0.68)');
    ctx.fillStyle = edgeVignette;
    ctx.fillRect(0, 0, W, H);

    // 2. SYMMETRICAL DRAGON VIP HEADER BANNER
    const bannerH = verticalMarginTop - 32;
    if (dragonAssets.headerBg) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, bannerH + 40);
      ctx.clip();

      ctx.globalAlpha = 0.88;
      this.drawImageCover(ctx, dragonAssets.headerBg, 0, 0, W, bannerH + 30);

      // Soft bottom melt into the dragon-scale body
      const bannerFade = ctx.createLinearGradient(0, 0, 0, bannerH + 40);
      bannerFade.addColorStop(0, 'rgba(6,5,5,0.52)');
      bannerFade.addColorStop(0.32, 'rgba(6,5,5,0.18)');
      bannerFade.addColorStop(0.75, 'rgba(7,6,6,0.62)');
      bannerFade.addColorStop(1, 'rgba(7,6,6,1)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = bannerFade;
      ctx.fillRect(0, 0, W, bannerH + 40);

      // Center darkening cushion so gold wordmark & headline stay ultra-sharp
      const centerGlow = ctx.createRadialGradient(W / 2, bannerH * 0.48, 30, W / 2, bannerH * 0.48, Math.min(W * 0.44, 620));
      centerGlow.addColorStop(0, 'rgba(4,3,3,0.82)');
      centerGlow.addColorStop(0.65, 'rgba(4,3,3,0.45)');
      centerGlow.addColorStop(1, 'rgba(4,3,3,0)');
      ctx.fillStyle = centerGlow;
      ctx.fillRect(0, 0, W, bannerH + 40);
      ctx.restore();
    }

    // Center golden dragon crest emblem (screen blend removes pure black background cleanly)
    if (dragonAssets.emblem) {
      ctx.save();
      const crestSize = 132;
      ctx.globalCompositeOperation = 'screen';
      ctx.shadowColor = 'rgba(245, 190, 75, 0.55)';
      ctx.shadowBlur = 24;
      ctx.drawImage(dragonAssets.emblem, (W - crestSize) / 2, 24, crestSize, crestSize);
      ctx.restore();
    }

    // Brand Wordmark: DRAGON
    ctx.save();
    const displayFont = '"Cinzel", "Georgia", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const brandY = 192;
    let brandFontSize = 68;
    ctx.font = `800 ${brandFontSize}px ${displayFont}`;
    while (ctx.measureText(brandLabel).width > W * 0.5 && brandFontSize > 42) {
      brandFontSize -= 4;
      ctx.font = `800 ${brandFontSize}px ${displayFont}`;
    }
    ctx.letterSpacing = '14px';
    const goldTextGrad = ctx.createLinearGradient(0, brandY - 34, 0, brandY + 34);
    goldTextGrad.addColorStop(0, '#FFF5C4');
    goldTextGrad.addColorStop(0.32, '#F0C35B');
    goldTextGrad.addColorStop(0.68, '#C88D2A');
    goldTextGrad.addColorStop(1, '#F7DC8C');
    ctx.shadowColor = 'rgba(0,0,0,0.95)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = goldTextGrad;
    ctx.fillText(brandLabel, W / 2, brandY);

    // Subtle flanking gold rules beside brand name
    const brandMeasuredW = ctx.measureText(brandLabel).width;
    const wingGap = 32;
    const wingLen = Math.min(200, Math.max(60, (W - brandMeasuredW) / 2 - 190));
    if (wingLen > 45) {
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      const leftLineEnd = W / 2 - brandMeasuredW / 2 - wingGap;
      const leftLineGrad = ctx.createLinearGradient(leftLineEnd - wingLen, 0, leftLineEnd, 0);
      leftLineGrad.addColorStop(0, 'rgba(212, 161, 62, 0)');
      leftLineGrad.addColorStop(1, 'rgba(245, 206, 108, 0.9)');
      ctx.strokeStyle = leftLineGrad;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(leftLineEnd - wingLen, brandY);
      ctx.lineTo(leftLineEnd, brandY);
      ctx.stroke();

      const rightLineStart = W / 2 + brandMeasuredW / 2 + wingGap;
      const rightLineGrad = ctx.createLinearGradient(rightLineStart, 0, rightLineStart + wingLen, 0);
      rightLineGrad.addColorStop(0, 'rgba(245, 206, 108, 0.9)');
      rightLineGrad.addColorStop(1, 'rgba(212, 161, 62, 0)');
      ctx.strokeStyle = rightLineGrad;
      ctx.beginPath();
      ctx.moveTo(rightLineStart, brandY);
      ctx.lineTo(rightLineStart + wingLen, brandY);
      ctx.stroke();

      this.drawDiamond(ctx, leftLineEnd + 8, brandY, 5, '#F5CE6C');
      this.drawDiamond(ctx, rightLineStart - 8, brandY, 5, '#F5CE6C');
    }
    ctx.restore();

    // Kicker tagline: 4K OTT · VIP COLLECTION
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 18px "Inter", sans-serif';
    ctx.letterSpacing = '7px';
    ctx.fillStyle = '#E8C36A';
    const kickerText = headerSubtitle
      ? `4K OTT  ·  VIP EDITION  ·  ${headerSubtitle}`
      : '4K OTT  ·  VIP EDITION';
    ctx.fillText(kickerText, W / 2, 238);
    ctx.restore();

    // Main Headline (Movie/Series Title)
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxHeaderWidth = W - horizontalMargin * 2 - 40;
    let headerFontSize = 54;
    ctx.font = `700 ${headerFontSize}px ${displayFont}`;
    ctx.letterSpacing = '4px';
    while (ctx.measureText(headerTitle).width > maxHeaderWidth && headerFontSize > 28) {
      headerFontSize -= 2;
      ctx.font = `700 ${headerFontSize}px ${displayFont}`;
    }
    ctx.shadowColor = 'rgba(0,0,0,0.95)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#FCF7E8';
    ctx.fillText(headerTitle, W / 2, 302);
    ctx.restore();

    // Ornamental divider line beneath header
    this.drawOrnamentalDivider(ctx, W / 2, 356, Math.min(W - horizontalMargin * 2, W * 0.72));

    // Subtle floating gold/crimson embers across the upper backdrop
    this.drawSubtleEmbers(ctx, W, verticalMarginTop + 120, 42, items.length * 17 + 13);

    // 3. RENDER EVERY POSTER CARD WITH VIP DRAGON 4K OTT FRAME
    const cardRadius = 16;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const col = i % columns;
      const row = Math.floor(i / columns);

      const x = horizontalMargin + col * (posterWidth + padding);
      const y = verticalMarginTop + row * (posterHeight + padding);

      const itemName = (item.name || item.title || item.stream_name || item.displayName || 'UNKNOWN_ITEM').toString().trim();
      const itemCategory = (item.category_name || item.genre || '').toString().trim();
      const rawUrl = normalizeImageUrl(item.cover || item.stream_icon || item.movie_image || item.icon || item.thumbnail || '');

      onProgress?.(`VIP DRAGON (${i + 1}/${items.length}): ${itemName.substring(0, 20)}...`);

      // Card ambient drop shadow + subtle deep ember glow
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 12;
      ctx.fillStyle = '#110D0C';
      this.roundRect(ctx, x, y, posterWidth, posterHeight, cardRadius);
      ctx.fill();
      ctx.restore();

      // Subtle outer crimson-gold backlight aura
      ctx.save();
      ctx.shadowColor = 'rgba(218, 152, 48, 0.24)';
      ctx.shadowBlur = 20;
      ctx.strokeStyle = 'rgba(218, 152, 48, 0.18)';
      ctx.lineWidth = 2;
      this.roundRect(ctx, x - 1, y - 1, posterWidth + 2, posterHeight + 2, cardRadius + 1);
      ctx.stroke();
      ctx.restore();

      // Poster artwork (clipped cleanly)
      ctx.save();
      this.roundRect(ctx, x, y, posterWidth, posterHeight, cardRadius);
      ctx.clip();

      // Base dark velvet slate behind image
      const cardBaseGrad = ctx.createLinearGradient(x, y, x, y + posterHeight);
      cardBaseGrad.addColorStop(0, '#1B1413');
      cardBaseGrad.addColorStop(1, '#0A0707');
      ctx.fillStyle = cardBaseGrad;
      ctx.fillRect(x, y, posterWidth, posterHeight);

      try {
        const img = await this.loadPosterArtwork(rawUrl, itemName, onProgress);
        this.drawImageCover(ctx, img, x, y, posterWidth, posterHeight);
      } catch {
        // Luxury fallback using gold dragon crest
        if (dragonAssets.emblem) {
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = 0.55;
          ctx.drawImage(dragonAssets.emblem, x + (posterWidth - 180) / 2, y + 170, 180, 180);
          ctx.restore();
        }
        ctx.fillStyle = '#E8C36A';
        ctx.textAlign = 'center';
        ctx.font = `700 26px ${displayFont}`;
        ctx.fillText(brandLabel, x + posterWidth / 2, y + 390);
      }

      // Top delicate dark gradient so 4K crest & Dragon stamp always pop cleanly
      const topScrim = ctx.createLinearGradient(x, y, x, y + 110);
      topScrim.addColorStop(0, 'rgba(6,4,4,0.74)');
      topScrim.addColorStop(0.55, 'rgba(6,4,4,0.22)');
      topScrim.addColorStop(1, 'rgba(6,4,4,0)');
      ctx.fillStyle = topScrim;
      ctx.fillRect(x, y, posterWidth, 110);

      // Glossy top-edge diagonal warm sheen for VIP glass depth
      const glassSheen = ctx.createLinearGradient(x, y, x + posterWidth * 0.7, y + posterHeight * 0.38);
      glassSheen.addColorStop(0, 'rgba(255, 232, 168, 0.08)');
      glassSheen.addColorStop(0.4, 'rgba(255, 232, 168, 0.02)');
      glassSheen.addColorStop(1, 'rgba(255, 232, 168, 0)');
      ctx.fillStyle = glassSheen;
      ctx.fillRect(x, y, posterWidth, posterHeight * 0.45);

      // Bottom rich obsidian-crimson cinema scrim for razor-sharp title contrast
      const bottomScrim = ctx.createLinearGradient(x, y + posterHeight * 0.42, x, y + posterHeight);
      bottomScrim.addColorStop(0, 'rgba(8,4,4,0)');
      bottomScrim.addColorStop(0.52, 'rgba(10,5,5,0.72)');
      bottomScrim.addColorStop(0.84, 'rgba(10,4,4,0.93)');
      bottomScrim.addColorStop(1, 'rgba(6,3,3,0.98)');
      ctx.fillStyle = bottomScrim;
      ctx.fillRect(x, y + posterHeight * 0.42, posterWidth, posterHeight * 0.58);

      // Very subtle crimson floor ember wash at bottom rim of each card
      const cardEmber = ctx.createLinearGradient(x, y + posterHeight - 60, x, y + posterHeight);
      cardEmber.addColorStop(0, 'rgba(180, 32, 24, 0)');
      cardEmber.addColorStop(1, 'rgba(180, 38, 22, 0.24)');
      ctx.fillStyle = cardEmber;
      ctx.fillRect(x, y + posterHeight - 60, posterWidth, 60);

      // Subtle dragon watermark emblem embedded behind text on each card (very low opacity)
      if (dragonAssets.emblem) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.09;
        const wmSize = 160;
        ctx.drawImage(dragonAssets.emblem, x + (posterWidth - wmSize) / 2, y + posterHeight - 255, wmSize, wmSize);
        ctx.restore();
      }

      // Top-Left: Mini Dragon Crest Medallion on every single poster frame
      this.drawCardDragonMedallion(ctx, dragonAssets.emblem, x + 16, y + 16, 48);

      // Top-Right: Brushed Gold 4K Badge
      this.drawCard4KBadge(ctx, x + posterWidth - 82, y + 18, 66, 32);

      // Category Metadata (unboxed gold text with delicate flanking ticks)
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (itemCategory) {
        ctx.save();
        ctx.font = '700 18px "Inter", sans-serif';
        ctx.letterSpacing = '2px';
        ctx.fillStyle = '#F2C763';
        ctx.shadowColor = 'rgba(0,0,0,0.95)';
        ctx.shadowBlur = 8;
        const cleanCat = this.truncateToWidth(ctx, itemCategory.toUpperCase(), posterWidth - 96);
        const catY = y + posterHeight - 166;
        const cw = ctx.measureText(cleanCat).width;
        ctx.fillText(cleanCat, x + posterWidth / 2, catY);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(242, 199, 99, 0.55)';
        ctx.lineWidth = 1.5;
        if (x + posterWidth / 2 - cw / 2 - 22 > x + 20) {
          ctx.beginPath();
          ctx.moveTo(x + posterWidth / 2 - cw / 2 - 24, catY);
          ctx.lineTo(x + posterWidth / 2 - cw / 2 - 8, catY);
          ctx.moveTo(x + posterWidth / 2 + cw / 2 + 8, catY);
          ctx.lineTo(x + posterWidth / 2 + cw / 2 + 24, catY);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Title
      ctx.save();
      ctx.font = '800 33px "Inter", sans-serif';
      ctx.letterSpacing = '0.5px';
      ctx.fillStyle = '#FFF9EC';
      ctx.shadowColor = 'rgba(0,0,0,0.98)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 3;
      const titleLines = this.getWrappedLines(ctx, itemName.toUpperCase(), posterWidth - 52);
      const titleLineHeight = 40;
      const linesToDraw = titleLines.slice(0, 3);
      const totalTitleHeight = linesToDraw.length * titleLineHeight;
      const titleStartY = (y + posterHeight - 86) - (totalTitleHeight / 2) + (titleLineHeight / 2);
      linesToDraw.forEach((line, index) => {
        ctx.fillText(line, x + posterWidth / 2, titleStartY + index * titleLineHeight);
      });
      ctx.restore();

      // Bottom gold signature rule inside each frame
      const cardRuleGrad = ctx.createLinearGradient(x + 48, 0, x + posterWidth - 48, 0);
      cardRuleGrad.addColorStop(0, 'rgba(242,199,99,0)');
      cardRuleGrad.addColorStop(0.5, 'rgba(242,199,99,0.75)');
      cardRuleGrad.addColorStop(1, 'rgba(242,199,99,0)');
      ctx.fillStyle = cardRuleGrad;
      ctx.fillRect(x + 48, y + posterHeight - 24, posterWidth - 96, 2);

      // End clipping
      ctx.restore();

      // Double Metallic Burnished Gold Border on every single frame
      const frameGrad = ctx.createLinearGradient(x, y, x + posterWidth, y + posterHeight);
      frameGrad.addColorStop(0, '#FBE295');
      frameGrad.addColorStop(0.28, '#B88022');
      frameGrad.addColorStop(0.5, '#FFF0B8');
      frameGrad.addColorStop(0.76, '#9B2C22');
      frameGrad.addColorStop(1, '#E6B84F');

      ctx.save();
      ctx.strokeStyle = frameGrad;
      ctx.lineWidth = 3.5;
      this.roundRect(ctx, x, y, posterWidth, posterHeight, cardRadius);
      ctx.stroke();

      // Crisp inner recessed gold hairline
      ctx.strokeStyle = 'rgba(255, 232, 168, 0.32)';
      ctx.lineWidth = 1;
      this.roundRect(ctx, x + 6, y + 6, posterWidth - 12, posterHeight - 12, cardRadius - 5);
      ctx.stroke();
      ctx.restore();

      // Sculpted Dragon Corner Filigree Brackets (all 4 corners of every frame!)
      this.drawDragonCornerBrackets(ctx, x - 3, y - 3, posterWidth + 6, posterHeight + 6, 30);
    }

    // 4. OUTER VIP DOUBLE GOLD CANVAS FRAME
    const outerPad = 24;
    const outerGrad = ctx.createLinearGradient(0, 0, W, H);
    outerGrad.addColorStop(0, '#FDE69E');
    outerGrad.addColorStop(0.25, '#A9731C');
    outerGrad.addColorStop(0.5, '#F5CF6E');
    outerGrad.addColorStop(0.75, '#7A201A');
    outerGrad.addColorStop(1, '#E8BA4E');

    ctx.save();
    ctx.strokeStyle = outerGrad;
    ctx.lineWidth = 4;
    this.roundRect(ctx, outerPad, outerPad, W - outerPad * 2, H - outerPad * 2, 22);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(245, 206, 108, 0.3)';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, outerPad + 12, outerPad + 12, W - (outerPad + 12) * 2, H - (outerPad + 12) * 2, 14);
    ctx.stroke();
    ctx.restore();

    // Large corner diamond ornaments on outer canvas frame
    this.drawDragonCornerBrackets(ctx, outerPad + 6, outerPad + 6, W - (outerPad + 6) * 2, H - (outerPad + 6) * 2, 54);

    // 5. LUXURY VIP FOOTER
    const footerY = H - verticalMarginBottom / 2;
    this.drawOrnamentalDivider(ctx, W / 2, H - verticalMarginBottom + 24, Math.min(W - horizontalMargin * 2, W * 0.68));

    const footerText = this.resolveFooterText(options);
    ctx.save();
    ctx.textBaseline = 'middle';

    // Centered VIP page badge if split/numbered, else centered signature
    if (footerText) {
      ctx.font = '700 22px "Inter", sans-serif';
      ctx.letterSpacing = '4px';
      ctx.textAlign = 'center';
      const tw = ctx.measureText(footerText).width;
      const boxW = tw + 56;
      const boxH = 44;
      const boxX = (W - boxW) / 2;
      const boxY = footerY - boxH / 2 + 8;

      ctx.fillStyle = 'rgba(22, 14, 10, 0.9)';
      this.roundRect(ctx, boxX, boxY, boxW, boxH, 8);
      ctx.fill();

      ctx.strokeStyle = 'rgba(242, 199, 99, 0.72)';
      ctx.lineWidth = 1.5;
      this.roundRect(ctx, boxX, boxY, boxW, boxH, 8);
      ctx.stroke();

      ctx.fillStyle = '#FCE69B';
      ctx.fillText(footerText, W / 2, boxY + boxH / 2 + 1);
    } else {
      ctx.font = `700 24px ${displayFont}`;
      ctx.letterSpacing = '8px';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#E8C36A';
      ctx.fillText(`${brandLabel}  ·  4K OTT VIP`, W / 2, footerY + 8);
    }

    // Quiet flanking signatures when page badge is shown
    if (footerText && W >= 1100) {
      ctx.font = `600 18px ${displayFont}`;
      ctx.letterSpacing = '5px';
      ctx.fillStyle = 'rgba(242, 199, 99, 0.62)';
      ctx.textAlign = 'left';
      ctx.fillText(`${brandLabel} 4K OTT`, horizontalMargin, footerY + 9);
      ctx.textAlign = 'right';
      ctx.fillText('VIP COLLECTION', W - horizontalMargin, footerY + 9);
    }
    ctx.restore();

    try {
      return canvas.toDataURL('image/jpeg', 0.95);
    } catch {
      onProgress?.('EXPORT_SECURITY_BLOCK: SOME_POSTERS_RESTRICTED');
      throw new Error('POSTER_SECURITY_CONSTRAINT: Some images have security restrictions that blocked the high-quality export. This usually happens with localized IPTV posters. Try selecting different items.');
    }
  }

  private static resolveFooterText(options?: PosterGeneratorOptions): string {
    const pageNumber = options?.pageNumber;
    const totalPages = options?.totalPages;
    const pageLabel = options?.pageLabel;

    if (pageLabel) return pageLabel;
    if (pageNumber !== undefined) {
      if (totalPages !== undefined && totalPages > 1) {
        return `PAGE ${pageNumber} / ${totalPages}`;
      }
      if (totalPages === undefined) {
        return `PART ${pageNumber}`;
      }
    }
    return '';
  }

  private static async loadPosterArtwork(
    rawUrl: string,
    itemName: string,
    onProgress?: (msg: string) => void
  ): Promise<HTMLImageElement> {
    if (!rawUrl || !rawUrl.startsWith('http')) {
      throw new Error('NO_VALID_URL');
    }
    const proxyUrl = `https://images.weserv.nl/?url=${encodeURIComponent(rawUrl)}&w=600&h=900&fit=cover&output=jpg&q=95`;
    try {
      return await this.loadImage(proxyUrl);
    } catch {
      onProgress?.(`IMAGE_RETRY: [${itemName.substring(0, 15)}]...`);
      try {
        return await this.loadImage(`/api/image-proxy?url=${encodeURIComponent(rawUrl)}`);
      } catch {
        return await this.loadImage(rawUrl);
      }
    }
  }

  private static async loadDragonAssets(): Promise<DragonAssets> {
    if (this.dragonAssetsCache) return this.dragonAssetsCache;
    const safeLoad = (url: string) => this.loadImage(url).catch(() => null);
    const [headerBg, emblem, bgTexture] = await Promise.all([
      safeLoad(dragonHeaderBgUrl),
      safeLoad(dragonEmblemUrl),
      safeLoad(dragonBgTextureUrl)
    ]);
    this.dragonAssetsCache = { headerBg, emblem, bgTexture };
    return this.dragonAssetsCache;
  }

  private static async waitForFonts(timeoutMs: number): Promise<void> {
    if (typeof document === 'undefined' || !('fonts' in document)) return;
    await Promise.race([
      document.fonts.ready.then(() => undefined).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
    ]);
  }

  private static drawImageCover(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    x: number,
    y: number,
    w: number,
    h: number
  ) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) {
      ctx.drawImage(img, x, y, w, h);
      return;
    }
    const scale = Math.max(w / iw, h / ih);
    const sw = w / scale;
    const sh = h / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }

  private static drawCardDragonMedallion(
    ctx: CanvasRenderingContext2D,
    emblem: HTMLImageElement | null,
    x: number,
    y: number,
    size: number
  ) {
    ctx.save();
    const cx = x + size / 2;
    const cy = y + size / 2;

    // Dark obsidian circle backing with gold rim
    ctx.fillStyle = 'rgba(10, 6, 6, 0.86)';
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.fill();

    const rim = ctx.createLinearGradient(x, y, x + size, y + size);
    rim.addColorStop(0, '#FCE49A');
    rim.addColorStop(0.5, '#C08826');
    rim.addColorStop(1, '#F5CE6C');
    ctx.strokeStyle = rim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.stroke();

    if (emblem) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, size / 2 - 3, 0, Math.PI * 2);
      ctx.clip();
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(emblem, x + 4, y + 4, size - 8, size - 8);
      ctx.restore();
    } else {
      ctx.fillStyle = '#F5CE6C';
      ctx.font = 'bold 20px "Georgia", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('D', cx, cy + 1);
    }
    ctx.restore();
  }

  private static drawCard4KBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number
  ) {
    ctx.save();
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, '#FFF1B8');
    grad.addColorStop(0.42, '#E5B447');
    grad.addColorStop(1, '#B37B1C');
    ctx.fillStyle = grad;
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 10;
    this.roundRect(ctx, x, y, w, h, 6);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 250, 224, 0.75)';
    ctx.lineWidth = 1;
    this.roundRect(ctx, x + 1, y + 1, w - 2, h - 2, 5);
    ctx.stroke();

    ctx.fillStyle = '#190E08';
    ctx.font = '900 18px "Inter", sans-serif';
    ctx.letterSpacing = '1px';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('4K', x + w / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

  private static drawDragonCornerBrackets(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    arm: number
  ) {
    ctx.save();
    const drawCorner = (cx: number, cy: number, dx: number, dy: number) => {
      ctx.strokeStyle = '#FCE69B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx + dx * arm, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * arm);
      ctx.stroke();

      // Secondary ruby accent inner tick
      ctx.strokeStyle = 'rgba(180, 42, 32, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + dx * (arm * 0.65), cy + dy * 6);
      ctx.lineTo(cx + dx * 6, cy + dy * 6);
      ctx.lineTo(cx + dx * 6, cy + dy * (arm * 0.65));
      ctx.stroke();

      // Corner gold diamond cap
      this.drawDiamond(ctx, cx, cy, 4.5, '#FFF3C4');
    };

    drawCorner(x, y, 1, 1);
    drawCorner(x + w, y, -1, 1);
    drawCorner(x, y + h, 1, -1);
    drawCorner(x + w, y + h, -1, -1);
    ctx.restore();
  }

  private static drawOrnamentalDivider(ctx: CanvasRenderingContext2D, cx: number, y: number, totalWidth: number) {
    const half = totalWidth / 2;
    ctx.save();
    const grad = ctx.createLinearGradient(cx - half, y, cx + half, y);
    grad.addColorStop(0, 'rgba(218, 165, 58, 0)');
    grad.addColorStop(0.2, 'rgba(218, 165, 58, 0.65)');
    grad.addColorStop(0.5, 'rgba(255, 238, 178, 1)');
    grad.addColorStop(0.8, 'rgba(218, 165, 58, 0.65)');
    grad.addColorStop(1, 'rgba(218, 165, 58, 0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - half, y);
    ctx.lineTo(cx + half, y);
    ctx.stroke();

    this.drawDiamond(ctx, cx, y, 9, '#FCE69B');
    this.drawDiamond(ctx, cx, y, 4.5, '#9E2A20');
    this.drawDiamond(ctx, cx - 24, y, 4, '#E8BA4E');
    this.drawDiamond(ctx, cx + 24, y, 4, '#E8BA4E');
    ctx.restore();
  }

  private static drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private static drawSubtleEmbers(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    count: number,
    seed: number
  ) {
    ctx.save();
    let s = seed % 2147483647;
    const rand = () => {
      s = (s * 48271) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < count; i++) {
      const ex = rand() * width;
      const ey = rand() * height;
      const r = 1.2 + rand() * 3.2;
      const isGold = rand() > 0.42;
      ctx.globalAlpha = 0.16 + rand() * 0.45;
      ctx.fillStyle = isGold ? '#F8CF6A' : '#E05336';
      ctx.beginPath();
      ctx.arc(ex, ey, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private static truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let out = text;
    while (out.length > 3 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out.trim() + '…';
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
      const testLine = currentLine + words[n] + ' ';
      const metrics = ctx.measureText(testLine);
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

  private static wrapText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines: number = 2
  ) {
    const lines = this.getWrappedLines(ctx, text, maxWidth);
    const linesToDraw = lines.slice(0, maxLines);

    linesToDraw.forEach((line, i) => {
      ctx.fillText(line, x, y + i * lineHeight);
    });
  }
}
