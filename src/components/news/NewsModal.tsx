import React, { useState, useEffect, useCallback, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import type { NewsItem } from '../../domain/news';
import { API_CONFIG } from '../../domain/config';
import { fetchNews, fetchNewsBySlug } from '../../utils/newsService';
import { openUpdateDownload, getCurrentReleaseChannel } from '../../utils/updateService';
import { useI18n } from '../../i18n';

interface NewsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSlugOrVersion?: string;
}

type FilterTab = 'ALL' | 'RELEASE' | 'NEWS';

function isGif(url?: string | null): boolean {
  if (!url) return false;
  const clean = url.split('#')[0];
  return clean.toLowerCase().endsWith('.gif') || clean.toLowerCase().includes('.gif?') || clean.includes('/giphy.gif');
}

export function parseFramedImage(rawUrl?: string | null) {
  if (!rawUrl) return { cleanUrl: '', objectFit: 'cover' as const, objectPosition: '50% 50%' };
  try {
    const hashIdx = rawUrl.indexOf('#');
    if (hashIdx === -1) {
      return { cleanUrl: rawUrl, objectFit: 'cover' as const, objectPosition: '50% 50%' };
    }
    const cleanUrl = rawUrl.substring(0, hashIdx);
    const hash = rawUrl.substring(hashIdx + 1);
    const params = new URLSearchParams(hash);
    const fit = params.get('fit') === 'contain' ? 'contain' : 'cover';
    let objectPosition = '50% 50%';
    const pos = params.get('pos');
    if (pos) {
      let rawPos = pos;
      try {
        rawPos = decodeURIComponent(pos);
      } catch {
        rawPos = pos;
      }
      const cleaned = rawPos.replace(/%25/g, '').replace(/%/g, '');
      const parts = cleaned.trim().split(/[_ ,]+/);
      if (parts.length >= 2) {
        const x = parseInt(parts[0], 10);
        const y = parseInt(parts[1], 10);
        if (!isNaN(x) && !isNaN(y)) {
          objectPosition = `${Math.max(0, Math.min(100, x))}% ${Math.max(0, Math.min(100, y))}%`;
        }
      }
    }
    return { cleanUrl, objectFit: fit as 'cover' | 'contain', objectPosition };
  } catch {
    return { cleanUrl: rawUrl.split('#')[0] || rawUrl, objectFit: 'cover' as const, objectPosition: '50% 50%' };
  }
}

/**
 * Selectively freezes animated GIFs for items that are not currently active.
 * When isPlaying is false, renders a static canvas of the initial frame (zero animation cost).
 * When isPlaying is true, renders a live <img> playing the animated GIF.
 */
function GifAwareImage({
  src,
  alt,
  isPlaying,
  className
}: {
  src: string;
  alt?: string;
  isPlaying: boolean;
  className?: string;
}) {
  const cleanSrc = src.split('#')[0];
  const isAnimated = isGif(cleanSrc);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  React.useEffect(() => {
    if (!isAnimated || isPlaying) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth || 48;
      canvas.height = img.naturalHeight || 48;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = cleanSrc;
  }, [cleanSrc, isAnimated, isPlaying]);

  if (isAnimated && !isPlaying) {
    return (
      <canvas
        ref={canvasRef}
        className={className}
        title={alt}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt || ''}
      className={className}
    />
  );
}

// Client-side in-memory cache per locale to prevent redundant database/network calls on every open
const localeNewsCache: Record<string, { items: NewsItem[]; timestamp: number }> = {};
const CLIENT_CACHE_TTL_MS = 15 * 1000; // 15 seconds freshness threshold

export const NewsModal: React.FC<NewsModalProps> = ({
  isOpen,
  onClose,
  initialSlugOrVersion
}) => {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<NewsItem[]>(() => localeNewsCache[locale]?.items || []);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [loading, setLoading] = useState(false);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [isUnavailable, setIsUnavailable] = useState(false);
  const [unavailableError, setUnavailableError] = useState<string | null>(null);
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);

  // Load news and releases from the backend API with in-memory cache check
  const loadIntelligence = useCallback(async (forceRefresh = false) => {
    const cached = localeNewsCache[locale];
    // If cached news for this locale is fresh, use it directly without hitting the server
    if (!forceRefresh && cached && (Date.now() - cached.timestamp < CLIENT_CACHE_TTL_MS)) {
      setItems(cached.items);
      setIsUnavailable(false);
      setUnavailableError(null);
      return;
    }

    setLoading(true);
    setIsRateLimited(false);
    setRateLimitMessage(null);
    setIsUnavailable(false);
    setUnavailableError(null);

    const currentChannel = getCurrentReleaseChannel();
    const result = await fetchNews({ limit: 20, channel: currentChannel, locale });

    if (result.isRateLimited) {
      setIsRateLimited(true);
      setRateLimitMessage(result.error || t('news.rateLimitNotice'));
      if (cached) {
        setItems(cached.items);
      } else {
        setItems([]);
      }
    } else if (result.isUnavailable) {
      setIsUnavailable(true);
      setUnavailableError(result.error || null);
      delete localeNewsCache[locale];
      setItems([]);
    } else if (result.data?.items) {
      setIsUnavailable(false);
      setUnavailableError(null);
      localeNewsCache[locale] = { items: result.data.items, timestamp: Date.now() };
      setItems(result.data.items);
    } else {
      setIsUnavailable(false);
      setUnavailableError(null);
      setItems([]);
    }

    setLoading(false);
  }, [locale, t]);

  useEffect(() => {
    if (isOpen) {
      void loadIntelligence();
    }
  }, [isOpen, loadIntelligence]);

  // Filter items based on selected tab
  const filteredItems = useMemo(() => {
    if (filterTab === 'ALL') return items;
    if (filterTab === 'RELEASE') return items.filter((item) => item.type === 'RELEASE');
    return items.filter((item) => item.type !== 'RELEASE');
  }, [items, filterTab]);

  // Match initial slug or version when modal opens
  useEffect(() => {
    if (!initialSlugOrVersion || filteredItems.length === 0) return;

    const matchedIndex = filteredItems.findIndex(
      (item) =>
        item.slug === initialSlugOrVersion ||
        item.version === initialSlugOrVersion ||
        item.version?.replace(/^v/, '') === initialSlugOrVersion?.replace(/^v/, '')
    );

    if (matchedIndex !== -1) {
      setCurrentIndex(matchedIndex);
    }
  }, [initialSlugOrVersion, filteredItems]);

  // Keep index within bounds when filter changes
  useEffect(() => {
    if (currentIndex >= filteredItems.length) {
      setCurrentIndex(Math.max(0, filteredItems.length - 1));
    }
  }, [filteredItems.length, currentIndex]);

  const currentItem = filteredItems[currentIndex] || filteredItems[0] || null;

  // Asynchronously fetch complete post details by slug if content is missing
  useEffect(() => {
    if (!currentItem?.slug || currentItem.content) return;
    void fetchNewsBySlug(currentItem.slug, locale).then((res) => {
      if (res.data?.content) {
        setItems((prev) =>
          prev.map((it) => (it.slug === currentItem.slug ? { ...it, content: res.data!.content } : it))
        );
      }
    });
  }, [currentItem?.slug, currentItem?.content, locale]);

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (imagePreviewUrl) {
          setImagePreviewUrl(null);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'j') {
        if (currentIndex < filteredItems.length - 1) {
          setCurrentIndex((prev) => prev + 1);
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'k') {
        if (currentIndex > 0) {
          setCurrentIndex((prev) => prev - 1);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, currentIndex, filteredItems.length, onClose, imagePreviewUrl]);

  if (!isOpen) return null;

  const handleNext = () => {
    if (currentIndex < filteredItems.length - 1) {
      setCurrentIndex((prev) => prev + 1);
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const handleDownloadRelease = (version?: string | null, channel?: string | null) => {
    const platform = (window as any).sysInfo?.platform;
    const os = platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : 'win';
    const targetChannel = channel || 'stable';
    const downloadUrl = version
      ? `${API_CONFIG.baseUrl}/releases/download/${version}?os=${os}&channel=${targetChannel}`
      : `${API_CONFIG.baseUrl}/releases/download/latest?os=${os}&channel=${targetChannel}`;

    void openUpdateDownload(downloadUrl);
  };

  return (
    <div
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 bg-black/10 z-[200] flex items-center justify-center text-fg font-mono p-4 select-none"
    >
      <div className="w-full max-w-[980px] h-[660px] bg-panel border border-line shadow-2xl flex flex-col overflow-hidden relative">
        
        {/* Modal Top Header */}
        <div className="h-[40px] shrink-0 border-b border-line flex items-center px-4 justify-between bg-panel/70">
          <div className="flex items-center gap-3 text-[11px] tracking-[0.16em] uppercase">
            <span className="font-semibold text-fg">TERMIN<b className="text-accent font-semibold">US</b></span>
            <span className="text-line-2">/</span>
            <span className="text-accent font-semibold">// {t('news.title').toUpperCase()}</span>
          </div>

          {/* Filter Tabs */}
          <div className="flex items-center gap-1">
            {(['ALL', 'RELEASE', 'NEWS'] as FilterTab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => {
                  setFilterTab(tab);
                  setCurrentIndex(0);
                }}
                className={`h-[24px] px-2.5 text-[10px] tracking-[0.12em] uppercase transition-colors cursor-pointer border ${
                  filterTab === tab
                    ? 'border-accent bg-accent/15 text-accent font-medium'
                    : 'border-transparent text-fg-dim hover:text-fg hover:border-line'
                }`}
              >
                {tab === 'RELEASE' ? t('news.tabReleases') : tab === 'NEWS' ? t('news.tabNews') : t('news.tabAll')}
              </button>
            ))}
          </div>

          {/* Close Button */}
          <button
            onClick={onClose}
            title={t('common.close')}
            className="text-fg-dim hover:text-fg text-[18px] leading-none cursor-pointer px-1 py-0.5"
          >
            ×
          </button>
        </div>

        {/* Rate Limit Warning Banner */}
        {isRateLimited && (
          <div className="bg-warn/10 border-b border-warn/30 text-warn px-4 py-2 text-[11px] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold uppercase tracking-wider">[RATE LIMIT DETECTED]</span>
              <span>{rateLimitMessage}</span>
            </div>
            <button
              onClick={() => void loadIntelligence()}
              className="px-2 py-0.5 border border-warn/40 hover:bg-warn/20 text-[10px] uppercase cursor-pointer"
            >
              {t('news.retryButton')}
            </button>
          </div>
        )}

        {/* Modal Body: Unavailable / Loading / Content */}
        {isUnavailable && !loading ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-8 text-center bg-bg">
            <div className="max-w-[460px] w-full border border-line bg-panel/40 p-8 shadow-2xl flex flex-col items-center gap-4 relative">
              {/* Corner accents */}
              <div className="absolute top-0 left-0 w-2.5 h-2.5 border-t-2 border-l-2 border-accent" />
              <div className="absolute top-0 right-0 w-2.5 h-2.5 border-t-2 border-r-2 border-accent" />
              <div className="absolute bottom-0 left-0 w-2.5 h-2.5 border-b-2 border-l-2 border-accent" />
              <div className="absolute bottom-0 right-0 w-2.5 h-2.5 border-b-2 border-r-2 border-accent" />

              {/* Status Icon */}
              <div className="w-14 h-14 border border-line-2 bg-panel flex items-center justify-center text-fg-dim shadow-inner">
                <svg className="w-7 h-7 text-warn/85" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M18.364 5.636a9 9 0 010 12.728m0 0l-2.829-2.829m2.829 2.829L21 21M15.536 8.464a5 5 0 010 7.072m0 0l-2.829-2.829m-4.243 4.243a9 9 0 01-2.828-6.364c0-2.387.93-4.557 2.45-6.172m2.45 6.172a5 5 0 011.414-3.536m-1.414 3.536L3 3m5.464 12.536L3 21" />
                </svg>
              </div>

              {/* Status Badge */}
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-warn animate-pulse" />
                <span className="text-[10px] tracking-[0.2em] uppercase font-semibold text-warn">
                  {t('news.serviceOfflineBadge')}
                </span>
              </div>

              {/* Heading */}
              <div className="text-[14px] text-fg font-bold tracking-tight">
                {t('news.unavailableTitle')}
              </div>

              {/* Description */}
              <p className="text-[11px] text-fg-dim leading-relaxed max-w-[380px]">
                {t('news.unavailableDescription')}
              </p>

              {/* Error Detail */}
              {unavailableError && (
                <div className="text-[9.5px] text-fg-dim/70 font-mono bg-bg/80 px-3 py-1.5 border border-line max-w-full truncate">
                  {unavailableError}
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center gap-3 mt-2">
                <button
                  onClick={() => void loadIntelligence(true)}
                  disabled={loading}
                  className="px-4 py-1.5 border border-accent bg-accent/15 hover:bg-accent/25 text-accent text-[11px] font-medium tracking-wider uppercase cursor-pointer transition-colors flex items-center gap-2"
                >
                  <span className={loading ? 'animate-spin' : ''}>↻</span>
                  {t('news.retryButton')}
                </button>
                <button
                  onClick={onClose}
                  className="px-3 py-1.5 border border-line hover:border-line-2 hover:bg-panel text-fg-dim hover:text-fg text-[11px] tracking-wider uppercase cursor-pointer transition-colors"
                >
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        ) : loading && filteredItems.length === 0 ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-8 bg-bg">
            <div className="flex items-center gap-3 text-fg-dim text-[11px] uppercase tracking-wider font-mono">
              <span className="w-3.5 h-3.5 rounded-full border-[2px] border-line-2 border-t-accent animate-spin" />
              <span>{t('common.loading')}</span>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
          
          {/* Left Sidebar: Item List */}
          <div className="w-[300px] shrink-0 border-r border-line bg-panel/30 flex flex-col overflow-hidden">
            <div className="h-[32px] px-3 border-b border-line flex items-center justify-between text-[10px] uppercase text-fg-dim tracking-wider shrink-0 bg-panel/40">
              <span>{t('news.title')} ({filteredItems.length})</span>
              <div className="flex items-center gap-2">
                {loading && <span className="text-accent animate-pulse text-[9px]">{t('common.loading')}</span>}
                <button
                  onClick={() => void loadIntelligence(true)}
                  disabled={loading}
                  title={t('news.retryButton')}
                  className="hover:text-accent cursor-pointer transition-colors text-fg-dim text-[12px] leading-none px-1"
                >
                  ↻
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-line/40">
              {filteredItems.map((item, idx) => {
                const isSelected = idx === currentIndex;
                const isRelease = item.type === 'RELEASE';
                return (
                  <div
                    key={item.id || item.slug || idx}
                    onClick={() => setCurrentIndex(idx)}
                    className={`p-3 cursor-pointer transition-all flex flex-col gap-1.5 ${
                      isSelected
                        ? 'bg-accent/10 border-l-2 border-l-accent text-fg'
                        : 'hover:bg-panel/60 text-fg-mid hover:text-fg'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[9px] uppercase tracking-wider">
                      <span
                        className={`px-1.5 py-0.5 border text-[8.5px] font-semibold ${
                          isRelease
                            ? 'border-accent/40 bg-accent/20 text-accent'
                            : item.type === 'ANNOUNCEMENT'
                            ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-400'
                            : 'border-line-2 bg-panel text-fg-dim'
                        }`}
                      >
                        {item.type}
                      </span>
                      {item.version && (
                        <span className="text-accent font-mono">v{item.version}</span>
                      )}
                      {item.publishedAt && (
                        <span className="text-fg-dim text-[8.5px]">
                          {new Date(item.publishedAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric'
                          })}
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] font-medium leading-snug line-clamp-2">
                      {item.title || item.slug}
                    </div>

                    {item.summary && (
                      <div className="text-[10px] text-fg-dim line-clamp-2 leading-relaxed">
                        {item.summary}
                      </div>
                    )}

                    {item.author && (item.author.avatar || item.author.name) && (
                      <div className="flex items-center gap-2 mt-1 pt-1.5 border-t border-line/40 text-[10px]">
                        {item.author.avatar ? (
                          <GifAwareImage
                            src={item.author.avatar}
                            alt={item.author.name || 'Author'}
                            isPlaying={isSelected}
                            className="w-5 h-5 rounded-none border border-accent/50 object-cover shrink-0 shadow-[0_0_8px_rgba(167,139,250,0.2)]"
                          />
                        ) : (
                          <div className="w-5 h-5 rounded-none border border-accent/50 bg-accent/20 flex items-center justify-center text-[9px] text-accent font-bold shrink-0">
                            {item.author.name ? item.author.name[0].toUpperCase() : 'A'}
                          </div>
                        )}
                        <span className="truncate text-fg-mid font-medium">
                          by <strong className="text-fg font-semibold">{item.author.name || 'Terminus Team'}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}

              {filteredItems.length === 0 && (
                <div className="p-6 text-center text-fg-dim text-[11px]">
                  {t('news.empty')}
                </div>
              )}
            </div>
          </div>

          {/* Right Main Pane: Template Renderer */}
          <div className="flex-1 min-h-0 flex flex-col bg-bg overflow-y-auto">
            {currentItem ? (
              currentItem.type === 'RELEASE' ? (
                /* ---------------- TEMPLATE 1: RELEASE & PATCH NOTES ---------------- */
                <div className="p-6 flex flex-col gap-6 max-w-[640px] mx-auto w-full">
                  
                  {/* Release Hero Header */}
                  <div className="border border-accent/25 bg-accent/5 p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="text-accent text-[18px] font-bold tracking-tight">
                          Terminus v{currentItem.version || 'Latest'}
                        </span>
                        <span className="text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 border border-accent/40 bg-accent/20 text-accent font-semibold">
                          {currentItem.channel || 'STABLE'}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-[10px] text-fg-dim">
                        {currentItem.publishedAt && (
                          <span className="tracking-wide text-fg-mid font-mono">
                            Released {new Date(currentItem.publishedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Author right below title */}
                    {currentItem.author && (currentItem.author.avatar || currentItem.author.name) && (
                      <div className="flex items-center gap-2.5 my-1 text-[11px] text-fg-dim font-mono">
                        {currentItem.author.avatar ? (
                          <img
                            src={currentItem.author.avatar}
                            alt={currentItem.author.name || 'Author'}
                            className="w-7 h-7 rounded-none border border-accent/40 object-cover shrink-0 shadow-[0_0_6px_rgba(167,139,250,0.2)]"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-none border border-accent/40 bg-accent/15 flex items-center justify-center text-[10px] text-accent font-bold shrink-0">
                            {currentItem.author.name ? currentItem.author.name[0].toUpperCase() : 'A'}
                          </div>
                        )}
                        <span className="text-fg-mid">
                          By <strong className="text-fg font-semibold">{currentItem.author.name || 'Terminus Admin'}</strong>
                        </span>
                        {currentItem.publishedAt && (
                          <>
                            <span className="text-line-2">•</span>
                            <span className="text-fg-dim text-[10.5px]">
                              {new Date(currentItem.publishedAt).toLocaleDateString('en-US', {
                                dateStyle: 'medium'
                              })}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {/* Image Banner if present (supports PNG, JPG, GIF with Area Framing) */}
                    {currentItem.imageUrl && (() => {
                      const framed = parseFramedImage(currentItem.imageUrl);
                      return (
                        <div
                          onClick={() => setImagePreviewUrl(framed.cleanUrl || null)}
                          className={`relative group border border-line overflow-hidden rounded-[2px] cursor-zoom-in max-h-[200px] flex items-center justify-center ${
                            framed.objectFit === 'contain' ? 'bg-black/80' : 'bg-black/30'
                          }`}
                        >
                          <img
                            src={framed.cleanUrl}
                            alt={currentItem.title || 'Release banner'}
                            style={{
                              objectFit: framed.objectFit,
                              objectPosition: framed.objectPosition
                            }}
                            className="w-full h-full max-h-[200px] group-hover:scale-[1.01] transition-transform duration-300"
                          />
                          {isGif(framed.cleanUrl) && (
                            <span className="absolute top-2 right-2 bg-black/70 border border-accent/40 text-accent text-[9px] px-1.5 py-0.5 uppercase tracking-widest font-semibold">
                              GIF ANIMATION
                            </span>
                          )}
                        </div>
                      );
                    })()}

                    <div className="text-[13.5px] text-fg-mid leading-relaxed">
                      {currentItem.summary || currentItem.title}
                    </div>

                    {/* Primary Download Call to Action */}
                    <div className="pt-2 border-t border-accent/15 flex items-center justify-between gap-3">
                      <span className="text-[10px] text-fg-dim tracking-wide">
                        Verified Cloudflare R2 binary distribution
                      </span>
                      <button
                        onClick={() => handleDownloadRelease(currentItem.version, currentItem.channel)}
                        className="h-[30px] px-4 bg-accent/20 hover:bg-accent/30 border border-accent/50 hover:border-accent text-accent font-semibold text-[11px] tracking-[0.14em] uppercase transition-all cursor-pointer flex items-center gap-2 shadow-[0_0_12px_rgba(167,139,250,0.15)]"
                      >
                        <span>⚡</span>
                        <span>{t('news.downloadInstaller')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Formatted Changelog & Notes */}
                  <div className="flex flex-col gap-3">
                    <div className="text-[11px] text-accent tracking-[0.15em] uppercase pb-1 border-b border-line flex items-center gap-2">
                      <span>// RELEASE NOTES & CHANGELOG</span>
                    </div>

                    <div className="text-[14px] text-fg-mid leading-relaxed select-text">
                      <MarkdownFormatter text={currentItem.content || currentItem.summary || 'No changelog details provided.'} />
                    </div>
                  </div>
                </div>
              ) : (
                /* ---------------- TEMPLATE 2: GENERAL NEWS & ANNOUNCEMENT ---------------- */
                <div className="p-6 flex flex-col gap-5 max-w-[640px] mx-auto w-full">
                  
                  {/* Hero Media Banner (PNG, JPG, GIF with Area Framing) */}
                  {currentItem.imageUrl && (() => {
                    const framed = parseFramedImage(currentItem.imageUrl);
                    return (
                      <div
                        onClick={() => setImagePreviewUrl(framed.cleanUrl || null)}
                        className={`relative group border border-line overflow-hidden rounded-[2px] cursor-zoom-in max-h-[220px] flex items-center justify-center ${
                          framed.objectFit === 'contain' ? 'bg-black/80' : 'bg-black/30'
                        }`}
                      >
                        <img
                          src={framed.cleanUrl}
                          alt={currentItem.title || 'Intel graphic'}
                          style={{
                            objectFit: framed.objectFit,
                            objectPosition: framed.objectPosition
                          }}
                          className="w-full h-full max-h-[220px] group-hover:scale-[1.01] transition-transform duration-300"
                        />
                        {isGif(framed.cleanUrl) && (
                          <span className="absolute top-2 right-2 bg-black/75 border border-cyan-400/40 text-cyan-300 text-[9px] px-1.5 py-0.5 uppercase tracking-widest font-semibold">
                            GIF ANIMATION
                          </span>
                        )}
                      </div>
                    );
                  })()}

                  {/* Metadata Header */}
                  <div className="flex flex-col gap-2 pb-3 border-b border-line">
                    <div className="flex items-center justify-between text-[10px] uppercase text-fg-dim tracking-wider flex-wrap gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`px-1.5 py-0.5 border text-[9px] font-semibold ${
                            currentItem.type === 'ANNOUNCEMENT'
                              ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-400'
                              : 'border-line-2 bg-panel text-fg-mid'
                          }`}
                        >
                          {currentItem.type}
                        </span>

                        <span className="text-[9px] uppercase tracking-wider text-fg-dim">
                          // FIELD REPORT
                        </span>
                      </div>

                      {currentItem.publishedAt && (
                        <span className="text-[10px] font-mono text-fg-dim">
                          {new Date(currentItem.publishedAt).toLocaleDateString('en-US', {
                            dateStyle: 'medium'
                          })}
                        </span>
                      )}
                    </div>

                    <h2 className="text-[20px] font-bold text-fg tracking-tight leading-snug">
                      {currentItem.title}
                    </h2>

                    {/* Author right below title */}
                    {currentItem.author && (currentItem.author.avatar || currentItem.author.name) && (
                      <div className="flex items-center gap-2.5 my-1 text-[11px] text-fg-dim font-mono">
                        {currentItem.author.avatar ? (
                          <img
                            src={currentItem.author.avatar}
                            alt={currentItem.author.name || 'Author'}
                            className="w-7 h-7 rounded-none border border-accent/40 object-cover shrink-0 shadow-[0_0_6px_rgba(167,139,250,0.2)]"
                          />
                        ) : (
                          <div className="w-7 h-7 rounded-none border border-accent/40 bg-accent/15 flex items-center justify-center text-[10px] text-accent font-bold shrink-0">
                            {currentItem.author.name ? currentItem.author.name[0].toUpperCase() : 'A'}
                          </div>
                        )}
                        <span className="text-fg-mid">
                          By <strong className="text-fg font-semibold">{currentItem.author.name || 'Terminus Admin'}</strong>
                        </span>
                        {currentItem.publishedAt && (
                          <>
                            <span className="text-line-2">•</span>
                            <span className="text-fg-dim text-[10.5px]">
                              {new Date(currentItem.publishedAt).toLocaleDateString('en-US', {
                                dateStyle: 'medium'
                              })}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    {currentItem.summary && (
                      <p className="text-[13.5px] text-fg-mid leading-relaxed italic border-l-2 border-line-2 pl-3">
                        {currentItem.summary}
                      </p>
                    )}
                  </div>

                  {/* Formatted Article Body */}
                  <div className="text-[14px] text-fg-mid leading-relaxed select-text">
                    <MarkdownFormatter text={currentItem.content || currentItem.summary || ''} />
                  </div>
                </div>
              )
            ) : (
              <div className="m-auto text-fg-dim text-[11px]">
                Select a news article to view.
              </div>
            )}
          </div>
        </div>
      )}

        {/* Modal Footer: Navigation Controls */}
        {!isUnavailable && (
          <div className="h-[44px] shrink-0 border-t border-line flex items-center px-4 justify-between bg-panel/70 text-[10px] tracking-[0.14em] uppercase">
            <div className="text-fg-dim flex items-center gap-2">
              <span>{t('news.entryCounter')}</span>
              <span className="text-fg font-semibold">{filteredItems.length > 0 ? currentIndex + 1 : 0}</span>
              <span>of</span>
              <span className="text-fg font-semibold">{filteredItems.length}</span>
              <span className="text-fg-faint hidden sm:inline ml-2">// use ← → arrows to navigate</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handlePrev}
                disabled={currentIndex <= 0}
                className={`h-[28px] px-3 border flex items-center gap-1 cursor-pointer transition-colors ${
                  currentIndex <= 0
                    ? 'border-line/40 text-fg-faint cursor-not-allowed bg-transparent'
                    : 'border-line text-fg-mid hover:text-fg hover:border-accent bg-panel'
                }`}
              >
                <span>←</span>
                <span>{t('news.prevButton')}</span>
              </button>

              <button
                onClick={handleNext}
                disabled={currentIndex >= filteredItems.length - 1}
                className={`h-[28px] px-3 border flex items-center gap-1 cursor-pointer transition-colors ${
                  currentIndex >= filteredItems.length - 1
                    ? 'border-line/40 text-fg-faint cursor-not-allowed bg-transparent'
                    : 'border-accent/40 bg-accent/15 text-accent hover:bg-accent/25 hover:border-accent'
                }`}
              >
                <span>{t('news.nextButton')}</span>
                <span>→</span>
              </button>

              <button
                onClick={onClose}
                className="h-[28px] px-3 border border-line text-fg-mid hover:text-fg hover:border-line-2 ml-2 cursor-pointer bg-panel"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Media Fullscreen Preview Overlay (PNG, JPG, GIF) */}
      {imagePreviewUrl && (
        <div
          onClick={() => setImagePreviewUrl(null)}
          className="fixed inset-0 z-[250] bg-black/90 flex flex-col items-center justify-center p-6 cursor-zoom-out"
        >
          <div className="relative max-w-4xl max-h-[85vh] border border-line shadow-2xl overflow-hidden bg-panel">
            <img
              src={imagePreviewUrl}
              alt="Preview"
              className="w-full h-full object-contain max-h-[80vh]"
            />
            <div className="absolute top-3 right-3 bg-black/80 px-2 py-1 text-[10px] text-fg border border-line">
              ESC / Click to dismiss
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Cyber-styled, 1:1 ReactMarkdown renderer matching the Terminus Control Panel.
 * Handles headings, code blocks, lists, quotes, inline formatting, and working safe external links.
 */
function MarkdownFormatter({ text }: { text: string }) {
  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, href?: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!href) return;
    try {
      const parsed = new URL(href);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        console.warn('[NewsModal] Blocked non-http(s) external URL:', href);
        return;
      }
      if ((window as any).ipcRenderer) {
        void (window as any).ipcRenderer.invoke('open-external-url', parsed.href);
      } else {
        window.open(parsed.href, '_blank', 'noopener,noreferrer');
      }
    } catch {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  };

  if (!text) return null;

  return (
    <div className="terminus-markdown-root select-text">
      <style>{`
        .terminus-markdown-root blockquote {
          margin-top: 4px !important;
          margin-bottom: 4px !important;
          padding-top: 0px !important;
          padding-bottom: 0px !important;
        }
        .terminus-markdown-root blockquote p {
          margin-top: 0px !important;
          margin-bottom: 0px !important;
          padding-top: 0px !important;
          padding-bottom: 0px !important;
          line-height: 1.4 !important;
        }
        .terminus-markdown-root blockquote p + p {
          margin-top: 4px !important;
        }
      `}</style>
      <ReactMarkdown
        components={{
          h1: ({ node, ...props }) => (
            <h2 className="text-[19px] font-bold text-fg tracking-tight border-b border-line pb-1.5 mt-5 mb-3" {...props} />
          ),
          h2: ({ node, ...props }) => (
            <h3 className="text-[16.5px] font-bold text-accent tracking-wide border-b border-line/40 pb-1 mt-4 mb-2.5" {...props} />
          ),
          h3: ({ node, ...props }) => (
            <h4 className="text-[15px] font-bold text-fg tracking-wide mt-3.5 mb-2" {...props} />
          ),
          h4: ({ node, ...props }) => (
            <h5 className="text-[13.5px] font-semibold text-accent uppercase tracking-wider mt-3 mb-1.5" {...props} />
          ),
          p: ({ node, ...props }) => (
            <p className="text-[14px] text-fg-mid leading-relaxed my-1.5 whitespace-pre-wrap break-words" {...props} />
          ),
          strong: ({ node, ...props }) => (
            <strong className="font-semibold text-fg" {...props} />
          ),
          em: ({ node, ...props }) => (
            <em className="italic text-fg-mid" {...props} />
          ),
          ul: ({ node, ...props }) => (
            <ul className="list-disc list-inside space-y-1 my-2 text-[14px] text-fg-mid pl-1" {...props} />
          ),
          ol: ({ node, ...props }) => (
            <ol className="list-decimal list-inside space-y-1 my-2 text-[14px] text-fg-mid pl-1" {...props} />
          ),
          li: ({ node, ...props }) => (
            <li className="leading-relaxed whitespace-pre-wrap break-words" {...props} />
          ),
          blockquote: ({ node, children, ...props }) => {
            const cleanChildren = React.Children.toArray(children).filter(
              (c) => typeof c !== 'string' || c.trim() !== ''
            );
            return (
              <blockquote className="border-l-2 border-accent pl-3 text-[14px] text-fg-mid italic leading-[1.4] break-words" {...props}>
                {cleanChildren}
              </blockquote>
            );
          },
          code: ({ node, className, children, ...props }) => (
            <code
              className="bg-panel border border-line-2 px-1.5 py-0.5 text-accent text-[12.5px]"
              {...props}
            >
              {children}
            </code>
          ),
          pre: ({ node, children, ...props }) => (
            <pre
              className="bg-panel border border-line-2 p-3.5 my-3 overflow-x-auto text-[12.5px] text-fg-mid leading-relaxed"
              {...props}
            >
              {children}
            </pre>
          ),
          a: ({ node, href, children, ...props }) => (
            <a
              href={href}
              onClick={(e) => handleLinkClick(e, href)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent hover:text-accent-dim underline font-semibold cursor-pointer inline-flex items-center gap-1 transition-colors text-[14px]"
              {...props}
            >
              <span>{children}</span>
              <span className="text-[11px] opacity-70">↗</span>
            </a>
          ),
          img: ({ node, src, alt, ...props }) => (
            <img
              src={src}
              alt={alt}
              className="max-w-full rounded-none border border-line my-3 shadow-md"
              {...props}
            />
          ),
          hr: ({ node, ...props }) => (
            <hr className="border-line/40 my-4" {...props} />
          )
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
