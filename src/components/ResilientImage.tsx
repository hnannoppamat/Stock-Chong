import { memo, useEffect, useMemo, useState } from "react";

interface ResilientImageProps {
  src?: string;
  fallbackSrc?: string;
  fallbackUrls?: string[];
  alt: string;
  className?: string;
  fallbackIcon?: string;
  emptyLabel?: string;
  eager?: boolean;
  onUnavailable?: (unavailable: boolean) => void;
}

export const ResilientImage = memo(function ResilientImage({
  src,
  fallbackSrc,
  fallbackUrls,
  alt,
  className = "w-14 h-14 rounded-lg object-cover bg-surface-container shrink-0",
  fallbackIcon = "inventory_2",
  emptyLabel,
  eager = false,
  onUnavailable,
}: ResilientImageProps) {
  const candidates = useMemo(() => {
    const raw = [src, fallbackSrc, ...(fallbackUrls ?? [])];
    const unique: string[] = [];
    for (const item of raw) {
      const cleaned = typeof item === "string" ? item.trim() : "";
      if (cleaned && !unique.includes(cleaned)) {
        unique.push(cleaned);
      }
    }
    return unique;
  }, [src, fallbackSrc, fallbackUrls]);

  const candidateKey = candidates.join("|");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [candidateKey]);

  const activeSrc = candidates[activeIndex] || "";
  const isUnavailable = !activeSrc;

  useEffect(() => {
    onUnavailable?.(isUnavailable);
  }, [isUnavailable, onUnavailable]);

  if (isUnavailable) {
    return (
      <div
        className={`${className} flex flex-col items-center justify-center gap-0.5 bg-gradient-to-br from-surface-container-low to-surface-container text-on-surface-variant`}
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
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={eager ? "high" : "auto"}
      referrerPolicy="no-referrer"
      onError={() => {
        setActiveIndex((prev) => prev + 1);
      }}
      className={className}
    />
  );
});
