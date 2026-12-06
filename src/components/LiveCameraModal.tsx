import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useIosScrollLock } from "../utils/iosScrollLock";

interface LiveCameraModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onCapture: (file: File) => void;
}

type FacingMode = "environment" | "user";

export const LiveCameraModal = memo(function LiveCameraModal({
  open,
  title = "ถ่ายรูปหน้าร้านเพื่อเช็คอิน",
  subtitle = "ใช้กล้องถ่ายสดเท่านั้น (ไม่อนุญาตให้เลือกรูปจากเครื่อง)",
  onClose,
  onCapture,
}: LiveCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<FacingMode>("environment");
  const [isStarting, setIsStarting] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [nowText, setNowText] = useState<string>("");

  const stopStream = useCallback(() => {
    const activeStream = streamRef.current;
    if (activeStream) {
      activeStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setIsReady(false);
  }, []);

  const startCamera = useCallback(
    async (mode: FacingMode) => {
      stopStream();
      setErrorMessage("");
      setIsStarting(true);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setIsStarting(false);
        setErrorMessage(
          "อุปกรณ์หรือเบราว์เซอร์นี้ไม่รองรับการเปิดกล้องสด กรุณาเปิดผ่าน Chrome หรือ Safari บนมือถือ"
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1280 },
              height: { ideal: 960 },
            },
            audio: false,
          });
        } catch {
          // Fallback to any available camera (e.g., laptop webcam)
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
          setIsReady(true);
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setErrorMessage(
            "ยังไม่ได้อนุญาตให้เข้าถึงกล้อง กรุณากดอนุญาตกล้องในการตั้งค่าเบราว์เซอร์แล้วลองใหม่อีกครั้ง"
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setErrorMessage(
            "ไม่พบกล้องบนอุปกรณ์นี้ กรุณาใช้อุปกรณ์ที่มีกล้องเพื่อถ่ายรูปหน้าร้าน"
          );
        } else if (name === "NotReadableError" || name === "TrackStartError") {
          setErrorMessage(
            "กล้องกำลังถูกใช้งานโดยแอปอื่นอยู่ กรุณาปิดแอปอื่นแล้วลองเปิดกล้องใหม่"
          );
        } else {
          setErrorMessage(
            "ไม่สามารถเปิดกล้องได้ในขณะนี้ กรุณาตรวจสอบสิทธิ์กล้องแล้วลองใหม่"
          );
        }
      } finally {
        setIsStarting(false);
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!open) {
      stopStream();
      setErrorMessage("");
      return;
    }
    void startCamera(facingMode);
    return () => {
      stopStream();
    };
  }, [open, facingMode, startCamera, stopStream]);

  // Live Thai date/time stamp shown on camera viewfinder
  useEffect(() => {
    if (!open) return;
    const updateClock = () => {
      const now = new Date();
      try {
        const d = now.toLocaleDateString("th-TH", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        });
        const t = now.toLocaleTimeString("th-TH", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
        setNowText(`${d} ${t} น.`);
      } catch {
        setNowText(now.toLocaleString());
      }
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !isReady || isCapturing) return;
    const srcW = video.videoWidth;
    const srcH = video.videoHeight;
    if (!srcW || !srcH) return;

    setIsCapturing(true);
    try {
      const maxDim = 760;
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement("canvas");
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setErrorMessage("ไม่สามารถประมวลผลภาพจากกล้องได้ กรุณาลองใหม่");
        return;
      }

      if (facingMode === "user") {
        ctx.save();
        ctx.translate(dstW, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, 0, 0, dstW, dstH);
        ctx.restore();
      } else {
        ctx.drawImage(video, 0, 0, dstW, dstH);
      }

      // Burn live storefront timestamp watermark into the captured frame
      const stampText = `ร้านจง Dénew Bag Store · ${nowText || new Date().toLocaleString("th-TH")}`;
      const fontSize = Math.max(14, Math.round(dstW * 0.024));
      ctx.font = `600 ${fontSize}px sans-serif`;
      const paddingX = Math.round(fontSize * 0.75);
      const paddingY = Math.round(fontSize * 0.45);
      const textWidth = ctx.measureText(stampText).width;
      const boxW = Math.min(dstW - 20, textWidth + paddingX * 2);
      const boxH = fontSize + paddingY * 2;
      const boxX = 12;
      const boxY = dstH - boxH - 12;

      ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(stampText, boxX + paddingX, boxY + boxH / 2, boxW - paddingX * 2);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.72)
      );

      // Release canvas memory
      canvas.width = 0;
      canvas.height = 0;

      if (!blob) {
        setErrorMessage("ไม่สามารถบันทึกรูปถ่ายได้ กรุณาลองถ่ายใหม่");
        return;
      }

      const file = new File([blob], `checkin-${Date.now()}.jpg`, {
        type: "image/jpeg",
        lastModified: Date.now(),
      });

      stopStream();
      onCapture(file);
    } finally {
      setIsCapturing(false);
    }
  };

  useIosScrollLock(open);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#111417] text-white border border-white/15 shadow-2xl overflow-hidden flex flex-col">
        {/* Top Bar */}
        <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-white/10">
          <div className="min-w-0">
            <h3 className="text-[15px] font-bold leading-tight truncate flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[19px] text-[#5eead4]">
                photo_camera
              </span>
              <span>{title}</span>
            </h3>
            <p className="text-[11px] text-white/70 mt-0.5 truncate">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดกล้อง"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Live Camera Viewfinder */}
        <div className="relative w-full aspect-[4/3] bg-black flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={() => setIsReady(true)}
            className={`w-full h-full object-cover ${
              facingMode === "user" ? "-scale-x-100" : ""
            } ${errorMessage ? "hidden" : "block"}`}
          />

          {/* Live Timestamp Badge */}
          {!errorMessage && isReady && (
            <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/75 text-white text-[11.5px] font-semibold tabular-nums flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#34d399]" />
              <span>ร้านจง · {nowText}</span>
            </div>
          )}

          {/* Starting Spinner */}
          {isStarting && !errorMessage && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 text-white/90">
              <span className="material-symbols-outlined text-[32px] animate-spin text-[#5eead4]">
                progress_activity
              </span>
              <p className="text-[13px] font-semibold">กำลังเปิดกล้องถ่ายรูป...</p>
            </div>
          )}

          {/* Error State (No Gallery Fallback) */}
          {errorMessage && (
            <div className="p-6 text-center flex flex-col items-center gap-3 max-w-sm">
              <div className="w-12 h-12 rounded-2xl bg-red-500/20 text-red-300 flex items-center justify-center">
                <span className="material-symbols-outlined text-[28px]">
                  no_photography
                </span>
              </div>
              <p className="text-[13px] text-white/90 leading-relaxed">
                {errorMessage}
              </p>
              <button
                type="button"
                onClick={() => void startCamera(facingMode)}
                className="h-10 px-4 rounded-xl bg-[#0f766e] hover:bg-[#0d625b] text-white text-[13px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">refresh</span>
                <span>ลองเปิดกล้องอีกครั้ง</span>
              </button>
            </div>
          )}
        </div>

        {/* Bottom Camera Controls */}
        <div className="px-4 py-3.5 bg-[#171b20] flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={isStarting || isCapturing}
            onClick={() =>
              setFacingMode((prev) => (prev === "environment" ? "user" : "environment"))
            }
            className="h-10 px-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              flip_camera_ios
            </span>
            <span>สลับกล้อง</span>
          </button>

          <button
            type="button"
            disabled={!isReady || isStarting || isCapturing || Boolean(errorMessage)}
            onClick={() => void handleCapture()}
            className="h-12 px-6 rounded-full bg-[#14b8a6] hover:bg-[#0d9488] disabled:opacity-40 text-white text-[14px] font-extrabold flex items-center gap-2 shadow-lg cursor-pointer active:scale-95 transition-all"
          >
            <span className="material-symbols-outlined text-[22px]">
              {isCapturing ? "progress_activity" : "camera"}
            </span>
            <span>{isCapturing ? "กำลังบันทึกภาพ..." : "ถ่ายรูปเช็คอิน"}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-10 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white/85 text-[12px] font-semibold cursor-pointer"
          >
            ยกเลิก
          </button>
        </div>
      </div>
    </div>
  );
});
