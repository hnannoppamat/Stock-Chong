import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getFullResImageUrl,
  getLocalBlobPreviewUrl,
  getProxiedImageUrl,
  getThumbnailImageUrl,
  hasImageUrlLoaded,
  markImageUrlLoaded,
  reportDirectCdnImageFailure,
  shouldPreferProxiedImages,
} from "../utils/image";
import { useIosScrollLock } from "../utils/iosScrollLock";

export interface LightboxImageItem {
  url: string;
  fallbackUrls?: string[];
  label: string;
  subtitle?: string;
  colorName?: string;
}

interface ImageLightboxModalProps {
  images: LightboxImageItem[];
  initialIndex?: number;
  onClose: () => void;
  onSaveTaggedPhoto?: (item: LightboxImageItem, index: number) => void;
  savingTaggedPhoto?: boolean;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getTouchDistance(t1: React.Touch, t2: React.Touch): number {
  const dx = t1.clientX - t2.clientX;
  const dy = t1.clientY - t2.clientY;
  return Math.hypot(dx, dy);
}

function resolveBestPreviewUrl(raw?: string): string {
  if (!raw) return "";
  const localBlob = getLocalBlobPreviewUrl(raw);
  if (localBlob) return localBlob;
  const thumb = getThumbnailImageUrl(raw);
  if (!thumb) return "";
  if (shouldPreferProxiedImages() && thumb.startsWith("https://")) {
    return getProxiedImageUrl(thumb) || thumb;
  }
  return thumb;
}

export const ImageLightboxModal = memo(function ImageLightboxModal({
  images,
  initialIndex = 0,
  onClose,
  onSaveTaggedPhoto,
  savingTaggedPhoto = false,
}: ImageLightboxModalProps) {
  const safeInitial = clamp(initialIndex, 0, Math.max(0, images.length - 1));
  const [activeIdx, setActiveIdx] = useState(safeInitial);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [isLoaded, setIsLoaded] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [candidateIdx, setCandidateIdx] = useState(0);

  // Refs for smooth 60fps pinch-to-zoom & pan on iPad Safari
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);
  const dragStartRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const lastTapAtRef = useRef<number>(0);
  const mainImgRef = useRef<HTMLImageElement | null>(null);

  const activeItem = images[activeIdx];

  const fullResCandidates = useMemo(() => {
    if (!activeItem) return [];
    const instantBlobList: string[] = [];
    const directList: string[] = [];
    const proxyList: string[] = [];
    const localList: string[] = [];
    const pushUnique = (arr: string[], u: string) => {
      if (u && !arr.includes(u)) arr.push(u);
    };
    const add = (raw?: string) => {
      if (!raw) return;
      const localBlob = getLocalBlobPreviewUrl(raw);
      if (localBlob) pushUnique(instantBlobList, localBlob);
      for (const candidate of [getFullResImageUrl(raw), getThumbnailImageUrl(raw)]) {
        if (!candidate) continue;
        if (candidate.startsWith("https://")) {
          pushUnique(directList, candidate);
          const proxied = getProxiedImageUrl(candidate);
          if (proxied) pushUnique(proxyList, proxied);
        } else {
          pushUnique(localList, candidate);
        }
      }
    };
    add(activeItem.url);
    activeItem.fallbackUrls?.forEach(add);
    return shouldPreferProxiedImages()
      ? [...instantBlobList, ...proxyList, ...directList, ...localList]
      : [...instantBlobList, ...directList, ...proxyList, ...localList];
  }, [activeItem]);

  const activeSrc = fullResCandidates[candidateIdx] || "";
  const instantThumbSrc = useMemo(() => {
    if (!activeItem) return "";
    const thumb = resolveBestPreviewUrl(activeItem.url);
    return thumb && thumb !== activeSrc ? thumb : "";
  }, [activeItem, activeSrc]);

  const resetZoom = useCallback(() => {
    setScale(1);
    setTranslate({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    setActiveIdx(clamp(initialIndex, 0, Math.max(0, images.length - 1)));
  }, [initialIndex, images.length]);

  useEffect(() => {
    resetZoom();
    setCandidateIdx(0);
    const first = fullResCandidates[0] || "";
    const alreadyWarm = Boolean(
      first && (first.startsWith("blob:") || hasImageUrlLoaded(first))
    );
    setIsLoaded(alreadyWarm);
    setThumbLoaded(Boolean(instantThumbSrc && hasImageUrlLoaded(instantThumbSrc)));
  }, [activeIdx, resetZoom, fullResCandidates, instantThumbSrc]);

  // Immediately clear spinner if browser already decoded cached image synchronously
  useEffect(() => {
    const img = mainImgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && activeSrc) {
      markImageUrlLoaded(activeSrc);
      setIsLoaded(true);
    }
  }, [activeSrc]);

  // Preload adjacent gallery images in background so next/prev swipes open in 0ms
  useEffect(() => {
    if (images.length <= 1) return;
    const neighborIndices = [
      (activeIdx + 1) % images.length,
      (activeIdx - 1 + images.length) % images.length,
    ];
    const preloads: HTMLImageElement[] = [];
    for (const idx of neighborIndices) {
      const item = images[idx];
      if (!item?.url) continue;
      const fullUrl =
        getLocalBlobPreviewUrl(item.url) || getFullResImageUrl(item.url);
      if (!fullUrl || hasImageUrlLoaded(fullUrl)) continue;
      const targetUrl =
        shouldPreferProxiedImages() && fullUrl.startsWith("https://")
          ? getProxiedImageUrl(fullUrl) || fullUrl
          : fullUrl;
      const img = new Image();
      if (targetUrl.startsWith("https://")) {
        img.referrerPolicy = "no-referrer";
      }
      img.onload = () => markImageUrlLoaded(targetUrl);
      img.src = targetUrl;
      preloads.push(img);
    }
    return () => {
      preloads.forEach((img) => {
        img.onload = null;
      });
    };
  }, [activeIdx, images]);

  // Lock background page scroll cleanly on iOS while lightbox is open
  useIosScrollLock(true);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && images.length > 1) {
        setActiveIdx((prev) => (prev - 1 + images.length) % images.length);
      } else if (e.key === "ArrowRight" && images.length > 1) {
        setActiveIdx((prev) => (prev + 1) % images.length);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, [images.length, onClose]);

  const adjustScale = useCallback((nextScale: number) => {
    const clamped = clamp(Number(nextScale.toFixed(2)), MIN_SCALE, MAX_SCALE);
    setScale(clamped);
    if (clamped <= 1.01) {
      setTranslate({ x: 0, y: 0 });
    }
  }, []);

  const handleToggleDoubleTap = useCallback(() => {
    if (scale > 1.2) {
      resetZoom();
    } else {
      setScale(2.4);
      setTranslate({ x: 0, y: 0 });
    }
  }, [scale, resetZoom]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      pinchStartDistRef.current = getTouchDistance(e.touches[0], e.touches[1]);
      pinchStartScaleRef.current = scale;
      dragStartRef.current = null;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapAtRef.current < 280) {
        lastTapAtRef.current = 0;
        handleToggleDoubleTap();
        return;
      }
      lastTapAtRef.current = now;
      if (scale > 1.05) {
        dragStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          tx: translate.x,
          ty: translate.y,
        };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const ratio = dist / Math.max(10, pinchStartDistRef.current);
      const next = clamp(pinchStartScaleRef.current * ratio, MIN_SCALE, MAX_SCALE);
      setScale(next);
      if (next <= 1.02) {
        setTranslate({ x: 0, y: 0 });
      }
    } else if (e.touches.length === 1 && dragStartRef.current && scale > 1.05) {
      const dx = e.touches[0].clientX - dragStartRef.current.x;
      const dy = e.touches[0].clientY - dragStartRef.current.y;
      const maxOffset = Math.max(120, (scale - 1) * 280);
      setTranslate({
        x: clamp(dragStartRef.current.tx + dx, -maxOffset, maxOffset),
        y: clamp(dragStartRef.current.ty + dy, -maxOffset, maxOffset),
      });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartDistRef.current = null;
    }
    if (e.touches.length === 0) {
      dragStartRef.current = null;
      if (scale <= 1.05) {
        resetZoom();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const delta = e.deltaY < 0 ? 0.3 : -0.3;
    adjustScale(scale + delta);
  };

  if (!activeItem) return null;

  const transformStyle = {
    transform: `translate3d(${translate.x}px, ${translate.y}px, 0) scale(${scale})`,
    transformOrigin: "center center",
    transition:
      pinchStartDistRef.current || dragStartRef.current
        ? "none"
        : "transform 150ms ease-out",
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`ดูรูปสินค้าความละเอียดสูง ${activeItem.label}`}
      className="fixed inset-0 z-[90] bg-black/95 flex flex-col justify-between p-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:p-5 select-none"
      onClick={(e) => {
        e.stopPropagation();
        if (scale <= 1.05) {
          onClose();
        }
      }}
    >
      {/* Top Header Bar (Close button anchored top-right) */}
      <div
        className="flex items-center justify-between gap-3 text-white z-20"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex flex-col">
          <div className="flex items-center gap-2 min-w-0">
            <p className="text-[14px] sm:text-[15px] font-bold truncate">
              {activeItem.label}
            </p>
            {images.length > 1 && (
              <span className="text-[12px] text-white/75 tabular-nums shrink-0">
                {activeIdx + 1} / {images.length}
              </span>
            )}
          </div>
          {activeItem.subtitle && (
            <p className="text-[11.5px] text-white/70 truncate">
              {activeItem.subtitle}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onSaveTaggedPhoto && (
            <button
              type="button"
              disabled={savingTaggedPhoto}
              onClick={() => onSaveTaggedPhoto(activeItem, activeIdx)}
              aria-label="บันทึกรูปพร้อมป้ายรหัส SKU และราคา"
              title="บันทึกรูปพร้อมป้ายรหัส SKU + ราคา ไว้ส่งให้ลูกค้า"
              className="h-10 px-3 sm:px-3.5 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-60 text-on-primary flex items-center justify-center gap-1.5 text-[12.5px] sm:text-[13px] font-semibold cursor-pointer transition-colors"
            >
              <span
                className={`material-symbols-outlined text-[18px] ${
                  savingTaggedPhoto ? "animate-spin" : ""
                }`}
              >
                {savingTaggedPhoto ? "progress_activity" : "tag"}
              </span>
              <span className="hidden sm:inline">
                {savingTaggedPhoto ? "กำลังสร้างรูป..." : "บันทึกรูปติดรหัส SKU"}
              </span>
              <span className="sm:hidden">
                {savingTaggedPhoto ? "กำลังสร้าง..." : "รูป SKU"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างรูปสินค้า"
            title="ปิด"
            className="h-10 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center gap-1 text-[13px] font-semibold cursor-pointer shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
            <span>ปิด</span>
          </button>
        </div>
      </div>

      {/* Pinch-to-Zoom Interactive Canvas */}
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center my-2 overflow-hidden touch-none"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleToggleDoubleTap}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onWheel={handleWheel}
      >
        {images.length > 1 && scale <= 1.05 && (
          <button
            type="button"
            aria-label="รูปก่อนหน้า"
            onClick={(e) => {
              e.stopPropagation();
              setActiveIdx((prev) => (prev - 1 + images.length) % images.length);
            }}
            className="absolute left-1 sm:left-3 z-20 w-10 h-10 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[24px]">
              chevron_left
            </span>
          </button>
        )}

        {!isLoaded && !thumbLoaded && activeSrc && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <div className="px-3.5 py-2 rounded-xl bg-white/12 text-white/85 text-[12px] font-medium flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px] animate-spin">
                progress_activity
              </span>
              <span>กำลังโหลดภาพ...</span>
            </div>
          </div>
        )}

        {/* Instant cached thumbnail preview shown underneath while full-res loads */}
        {!isLoaded && instantThumbSrc && (
          <img
            src={instantThumbSrc}
            alt={activeItem.label}
            loading="eager"
            decoding="sync"
            referrerPolicy={
              instantThumbSrc.startsWith("https://") ? "no-referrer" : undefined
            }
            draggable={false}
            onLoad={() => {
              markImageUrlLoaded(instantThumbSrc);
              setThumbLoaded(true);
            }}
            style={transformStyle}
            className="max-h-[78vh] max-w-[94vw] object-contain rounded-lg select-none"
          />
        )}

        {activeSrc ? (
          <img
            ref={mainImgRef}
            src={activeSrc}
            alt={activeItem.label}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            referrerPolicy={
              activeSrc.startsWith("https://") ? "no-referrer" : undefined
            }
            draggable={false}
            onLoad={() => {
              markImageUrlLoaded(activeSrc);
              setIsLoaded(true);
            }}
            onError={() => {
              if (activeSrc.startsWith("https://")) {
                reportDirectCdnImageFailure();
              }
              if (candidateIdx + 1 < fullResCandidates.length) {
                setCandidateIdx((prev) => prev + 1);
              } else {
                setIsLoaded(true);
              }
            }}
            style={transformStyle}
            className={`${
              !isLoaded && instantThumbSrc
                ? "absolute opacity-0 pointer-events-none"
                : "opacity-100"
            } max-h-[78vh] max-w-[94vw] object-contain rounded-lg select-none`}
          />
        ) : (
          <div className="text-white/70 text-[13px] flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[36px]">
              broken_image
            </span>
            <span>ไม่สามารถโหลดรูปภาพนี้ได้</span>
          </div>
        )}

        {images.length > 1 && scale <= 1.05 && (
          <button
            type="button"
            aria-label="รูปถัดไป"
            onClick={(e) => {
              e.stopPropagation();
              setActiveIdx((prev) => (prev + 1) % images.length);
            }}
            className="absolute right-1 sm:right-3 z-20 w-10 h-10 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[24px]">
              chevron_right
            </span>
          </button>
        )}
      </div>

      {/* Bottom Controls: Zoom Bar + Optional Multi-Image Thumbnail Strip */}
      <div
        className="flex flex-col items-center gap-2.5 z-20"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5 rounded-full bg-white/12 px-2 py-1 text-white text-[12px] tabular-nums">
          <button
            type="button"
            onClick={() => adjustScale(scale - 0.5)}
            disabled={scale <= MIN_SCALE}
            aria-label="ซูมออก"
            className="w-8 h-8 rounded-full hover:bg-white/20 disabled:opacity-35 flex items-center justify-center cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              zoom_out
            </span>
          </button>
          <span className="min-w-[46px] text-center font-semibold">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => adjustScale(scale + 0.5)}
            disabled={scale >= MAX_SCALE}
            aria-label="ซูมเข้า"
            className="w-8 h-8 rounded-full hover:bg-white/20 disabled:opacity-35 flex items-center justify-center cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              zoom_in
            </span>
          </button>
          {scale > 1.05 && (
            <button
              type="button"
              onClick={resetZoom}
              className="h-8 px-2.5 rounded-full bg-white/18 hover:bg-white/28 text-[11.5px] font-semibold cursor-pointer"
            >
              รีเซ็ต
            </button>
          )}
        </div>

        {images.length > 1 ? (
          <div className="flex items-center justify-center gap-2 overflow-x-auto max-w-full pb-0.5">
            {images.map((img, idx) => (
              <button
                key={`${img.url}-${idx}`}
                type="button"
                onClick={() => setActiveIdx(idx)}
                aria-label={img.label}
                className={`w-12 h-12 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer transition-opacity ${
                  idx === activeIdx
                    ? "border-white opacity-100"
                    : "border-transparent opacity-55 hover:opacity-90"
                }`}
              >
                <img
                  src={getThumbnailImageUrl(img.url)}
                  alt={img.label}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-center text-[11px] text-white/60">
            จีบ 2 นิ้วเพื่อซูม · แตะ 2 ครั้งเพื่อขยาย · ลากเลื่อนดูรายละเอียดได้
          </p>
        )}
      </div>
    </div>
  );
});
