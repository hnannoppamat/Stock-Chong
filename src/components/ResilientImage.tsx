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
  const [shouldLoad, setShouldLoad] = useState(
    () => eager || typeof IntersectionObserver === "undefined"
  );
  const placeholderRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveIndex(0);
  }, [candidateKey]);

  useEffect(() => {
    if (eager) {
      setShouldLoad(true);
      return;
    }
    if (shouldLoad) return;
    const node = placeholderRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setShouldLoad(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      {
        rootMargin: "180px 0px",
        threshold: 0.01,
      }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [eager, shouldLoad, candidateKey]);

  const activeSrc = candidates[activeIndex] || "";
  const isUnavailable = !activeSrc;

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

  if (!shouldLoad) {
    return (
      <div
        ref={placeholderRef}
        className={`${className} bg-surface-container`}
        role="img"
        aria-label={alt}
      />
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
      fetchPriority={eager ? "high" : "low"}
      referrerPolicy="no-referrer"
      onError={() => {
        setActiveIndex((prev) => prev + 1);
      }}
      className={className}
    />
  );
});
