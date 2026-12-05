import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getFullResImageUrl,
  getProxiedImageUrl,
  getThumbnailImageUrl,
  reportDirectCdnImageFailure,
  shouldPreferProxiedImages,
  subscribeProxyPreference,
} from "../utils/image";

interface ResilientImageProps {
  src?: string;
  fallbackSrc?: string;
  fallbackUrls?: string[];
  alt: string;
  className?: string;
  width?: number;
  height?: number;
  fallbackIcon?: string;
  emptyLabel?: string;
  eager?: boolean;
  /**
   * "thumb" (default): uses ImgBB's lightweight medium/thumb URL for fast low-RAM grids & tables,
   * automatically falling back to the full URL and same-origin image proxy if needed.
   * "full": loads the full-resolution URL directly (with same-origin proxy fallback).
   */
  variant?: "thumb" | "full";
  onUnavailable?: (unavailable: boolean) => void;
}

function inferPxFromTailwindToken(
  className: string,
  axis: "w" | "h",
  fallback: number
): number {
  const pxMatch = className.match(
    new RegExp(`(?:^|\\s)${axis}-\\[(\\d+)px\\](?:\\s|$)`)
  );
  if (pxMatch) {
    const val = Number(pxMatch[1]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  const scaleMatch = className.match(
    new RegExp(`(?:^|\\s)${axis}-(\\d+(?:\\.5)?)(?:\\s|$)`)
  );
  if (scaleMatch) {
    const val = Math.round(Number(scaleMatch[1]) * 4);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return fallback;
}

function appendRetryBust(url: string, retryRound: number): string {
  if (retryRound <= 0 || !url) return url;
  if (
    !url.startsWith("https://") &&
    !url.startsWith("/api/photos/") &&
    !url.startsWith("/api/image-proxy")
  ) {
    return url;
  }
  const [base, hash] = url.split("#");
  const sep = base.includes("?") ? "&" : "?";
  const next = `${base}${sep}imgretry=${retryRound}`;
  return hash ? `${next}#${hash}` : next;
}

export const ResilientImage = memo(function ResilientImage({
  src,
  fallbackSrc,
  fallbackUrls,
  alt,
  className = "w-14 h-14 rounded-lg object-cover bg-surface-container shrink-0",
  width,
  height,
  fallbackIcon = "inventory_2",
  emptyLabel,
  eager = false,
  variant = "thumb",
  onUnavailable,
}: ResilientImageProps) {
  const defaultDim = variant === "full" ? 640 : 240;
  const resolvedWidth =
    width ?? inferPxFromTailwindToken(className, "w", defaultDim);
  const resolvedHeight =
    height ?? inferPxFromTailwindToken(className, "h", resolvedWidth);

  const [preferProxy, setPreferProxy] = useState<boolean>(() =>
    shouldPreferProxiedImages()
  );

  useEffect(() => {
    return subscribeProxyPreference(() => {
      setPreferProxy(shouldPreferProxiedImages());
    });
  }, []);

  const candidates = useMemo(() => {
    const raw = [src, fallbackSrc, ...(fallbackUrls ?? [])];
    const directList: string[] = [];
    const proxyList: string[] = [];
    const localList: string[] = [];

    const pushUnique = (target: string[], u: string) => {
      if (u && !target.includes(u)) {
        target.push(u);
      }
    };

    for (const item of raw) {
      if (typeof item !== "string" || !item.trim()) continue;
      const orderedRaw =
        variant === "full"
          ? [getFullResImageUrl(item), getThumbnailImageUrl(item)]
          : [getThumbnailImageUrl(item), getFullResImageUrl(item)];

      for (const candidate of orderedRaw) {
        if (!candidate) continue;
        if (candidate.startsWith("https://")) {
          pushUnique(directList, candidate);
          const proxied = getProxiedImageUrl(candidate);
          if (proxied) {
            pushUnique(proxyList, proxied);
          }
        } else {
          pushUnique(localList, candidate);
        }
      }
    }

    // When direct CDN failed/stalled on this device (e.g. iPad Safari Private Relay / ISP block),
    // try the same-origin image proxy FIRST for instant reliable loading, with direct as fallback.
    const combined = preferProxy
      ? [...proxyList, ...directList, ...localList]
      : [...directList, ...proxyList, ...localList];

    const unique: string[] = [];
    for (const u of combined) {
      if (u && !unique.includes(u)) unique.push(u);
    }
    return unique;
  }, [src, fallbackSrc, fallbackUrls, variant, preferProxy]);

  const candidateKey = candidates.join("|");
  const [isNearViewport, setIsNearViewport] = useState<boolean>(
    () => eager || typeof IntersectionObserver === "undefined"
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [retryRound, setRetryRound] = useState(0);
  const [loadedSrc, setLoadedSrc] = useState("");
  const retryTimerRef = useRef<number | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (eager) {
      setIsNearViewport(true);
      return;
    }
    if (isNearViewport || typeof IntersectionObserver === "undefined") return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "260px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [eager, isNearViewport]);

  useEffect(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setActiveIndex(0);
    setRetryRound(0);
  }, [candidateKey]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  const rawActiveSrc = candidates[activeIndex] || "";
  const activeSrc = rawActiveSrc ? appendRetryBust(rawActiveSrc, retryRound) : "";
  const isUnavailable = !activeSrc;
  const isDirectExternal = rawActiveSrc.startsWith("https://");

  const advanceOnFailure = useCallback(() => {
    if (isDirectExternal) {
      reportDirectCdnImageFailure();
    }
    if (activeIndex + 1 < candidates.length) {
      setActiveIndex((prev) => prev + 1);
      return;
    }
    // Retry once after a short delay with cache-buster to bypass iPad Safari stale HTTP/2 error cache
    if (retryRound === 0 && candidates.length > 0) {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setRetryRound(1);
        setActiveIndex(0);
      }, 700);
      return;
    }
    setActiveIndex(candidates.length);
  }, [activeIndex, candidates.length, isDirectExternal, retryRound]);

  // Catch iPad Safari silent cached failures (img.complete && naturalWidth === 0)
  // and stall-timeout direct external CDN loads (>3.5s) so they failover to /api/image-proxy
  useEffect(() => {
    if (!isNearViewport || !activeSrc) return;

    const img = imgRef.current;
    if (img && img.complete) {
      if (img.naturalWidth > 0) {
        setLoadedSrc(activeSrc);
        return;
      }
      if (img.naturalWidth === 0) {
        advanceOnFailure();
        return;
      }
    }

    if (!isDirectExternal || loadedSrc === activeSrc) return;

    const stallTimer = window.setTimeout(() => {
      const currentImg = imgRef.current;
      if (!currentImg) return;
      if (!currentImg.complete || currentImg.naturalWidth === 0) {
        advanceOnFailure();
      }
    }, 3500);

    return () => {
      window.clearTimeout(stallTimer);
    };
  }, [isNearViewport, activeSrc, isDirectExternal, loadedSrc, advanceOnFailure]);

  // Auto-recover failed images on iPad/iPhone Safari when returning from another app or reconnecting
  useEffect(() => {
    if (!isUnavailable || candidates.length === 0) return;

    const triggerRecover = () => {
      if (document.visibilityState === "hidden") return;
      setRetryRound((prev) => prev + 1);
      setActiveIndex(0);
    };

    window.addEventListener("online", triggerRecover);
    document.addEventListener("visibilitychange", triggerRecover);
    return () => {
      window.removeEventListener("online", triggerRecover);
      document.removeEventListener("visibilitychange", triggerRecover);
    };
  }, [isUnavailable, candidates.length]);

  useEffect(() => {
    onUnavailable?.(isUnavailable);
  }, [isUnavailable, onUnavailable]);

  if (isUnavailable) {
    return (
      <div
        className={`${className} flex flex-col items-center justify-center gap-0.5 bg-surface-container text-on-surface-variant`}
        role="img"
        aria-label={alt}
      >
        <span className="material-symbols-outlined text-[22px] text-primary/80">
          {fallbackIcon}
        </span>
        {emptyLabel && (
          <span className="text-[9.5px] font-semibold leading-tight text-center px-1">
            {emptyLabel}
          </span>
        )}
      </div>
    );
  }

  if (!isNearViewport) {
    return (
      <div
        ref={sentinelRef}
        className={`${className} bg-surface-container/75`}
        role="img"
        aria-label={alt}
      />
    );
  }

  return (
    <img
      ref={imgRef}
      src={activeSrc}
      alt={alt}
      width={resolvedWidth}
      height={resolvedHeight}
      loading="eager"
      decoding="async"
      fetchPriority={eager ? "high" : "auto"}
      referrerPolicy={isDirectExternal ? "no-referrer" : undefined}
      onLoad={() => setLoadedSrc(activeSrc)}
      onError={advanceOnFailure}
      className={`block ${className}`}
    />
  );
});
