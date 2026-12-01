import { useEffect, useState } from "react";

interface ResilientImageProps {
  src?: string;
  fallbackSrc?: string;
  alt: string;
  className?: string;
  fallbackIcon?: string;
  eager?: boolean;
}

export function ResilientImage({
  src,
  fallbackSrc,
  alt,
  className = "w-14 h-14 rounded-lg object-cover bg-surface-container shrink-0",
  fallbackIcon = "inventory_2",
  eager = false,
}: ResilientImageProps) {
  const primarySrc = src?.trim() || "";
  const secondarySrc =
    fallbackSrc?.trim() && fallbackSrc.trim() !== primarySrc
      ? fallbackSrc.trim()
      : "";

  const [useFallback, setUseFallback] = useState(false);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setUseFallback(false);
    setHasError(false);
  }, [primarySrc, secondarySrc]);

  const activeSrc = useFallback ? secondarySrc : primarySrc || secondarySrc;

  if (!activeSrc || hasError) {
    return (
      <div
        className={`${className} flex items-center justify-center bg-gradient-to-br from-surface-container-low to-surface-container text-primary`}
        role="img"
        aria-label={alt}
      >
        <span className="material-symbols-outlined text-[24px]">{fallbackIcon}</span>
      </div>
    );
  }

  return (
    <img
      src={activeSrc}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!useFallback && primarySrc && secondarySrc) {
          setUseFallback(true);
        } else {
          setHasError(true);
        }
      }}
      className={className}
    />
  );
}
