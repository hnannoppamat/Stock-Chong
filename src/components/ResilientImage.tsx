import { memo, useEffect, useMemo, useRef, useState } from "react";
import { getFullResImageUrl, getThumbnailImageUrl } from "../utils/image";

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
   * automatically falling back to the full URL if needed.
   * "full": loads the full-resolution URL directly.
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
  if (!url.startsWith("https://") && !url.startsWith("/api/photos/")) {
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

  const candidates = useMemo(() => {
    const raw = [src, fallbackSrc, ...(fallbackUrls ?? [])];
    const unique: string[] = [];
    const pushUnique = (u: string) => {
      if (u && !unique.includes(u)) {
        unique.push(u);
      }
    };
    for (const item of raw) {
      if (typeof item !== "string" || !item.trim()) continue;
      if (variant === "full") {
        pushUnique(getFullResImageUrl(item));
      } else {
        const thumb = getThumbnailImageUrl(item);
        const full = getFullResImageUrl(item);
        pushUnique(thumb);
        if (full && full !== thumb) {
          pushUnique(full);
        }
      }
    }
    return unique;
  }, [src, fallbackSrc, fallbackUrls, variant]);

  const candidateKey = candidates.join("|");
  const [activeIndex, setActiveIndex] = useState(0);
  const [retryRound, setRetryRound] = useState(0);
  const retryTimerRef = useRef<number | null>(null);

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

  return (
    <img
      src={activeSrc}
      alt={alt}
      width={resolvedWidth}
      height={resolvedHeight}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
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
          }, 800);
          return;
        }
        setActiveIndex(candidates.length);
      }}
      className={className}
    />
  );
});
