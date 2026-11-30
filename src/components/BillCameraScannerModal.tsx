import { useCallback, useEffect, useRef, useState } from "react";

interface BillCameraScannerModalProps {
  onCapture: (file: File) => void;
  onClose: () => void;
}

export function BillCameraScannerModal({
  onCapture,
  onClose,
}: BillCameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<"environment" | "user">(
    "environment"
  );
  const [cameraState, setCameraState] = useState<
    "starting" | "ready" | "error"
  >("starting");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [isCapturing, setIsCapturing] = useState(false);

  const mountedRef = useRef(true);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopStream();
      setCameraState("starting");
      setErrorMessage("");

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraState("error");
        setErrorMessage(
          "เบราว์เซอร์นี้ไม่รองรับการเปิดกล้องสด กรุณาใช้ปุ่มถ่ายรูปหรือเลือกรูปบิลด้านล่างแทน"
        );
        return;
      }

      const constraintCandidates: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: { facingMode: mode },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;

      for (const constraints of constraintCandidates) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
          const name = err instanceof DOMException ? err.name : "";
          // Don't retry if user explicitly denied permission or no camera exists
          if (
            name === "NotAllowedError" ||
            name === "PermissionDeniedError" ||
            name === "NotFoundError" ||
            name === "DevicesNotFoundError"
          ) {
            break;
          }
        }
      }

      if (!mountedRef.current) {
        stream?.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
        return;
      }

      if (stream) {
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {
            // Autoplay promise may resolve after metadata loads
          });
        }
        setCameraState("ready");
      } else {
        stopStream();
        setCameraState("error");
        const name = lastErr instanceof DOMException ? lastErr.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setErrorMessage(
            "ยังไม่ได้อนุญาตสิทธิ์เข้าถึงกล้อง กรุณากดอนุญาตสิทธิ์กล้อง หรือใช้ปุ่มถ่ายรูป / เลือกรูปบิลด้านล่างแทน"
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setErrorMessage(
            "ไม่พบกล้องบนอุปกรณ์นี้ สามารถเลือกรูปบิลจากคลังภาพเพื่อให้ AI อ่านได้ทันที"
          );
        } else {
          setErrorMessage(
            "ไม่สามารถเปิดกล้องสดได้ในขณะนี้ กรุณาใช้ปุ่มถ่ายรูปจากเครื่องหรือเลือกรูปบิลด้านล่างแทน"
          );
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    mountedRef.current = true;
    void startCamera(facingMode);
    return () => {
      mountedRef.current = false;
      stopStream();
    };
  }, [facingMode, startCamera, stopStream]);

  // Release camera hardware when iOS suspends/backgrounds the page to avoid hardware locks
  useEffect(() => {
    const handlePageHide = () => {
      stopStream();
    };
    const handleVisibility = () => {
      if (document.hidden) {
        stopStream();
      } else if (mountedRef.current && !streamRef.current) {
        void startCamera(facingMode);
      }
    };
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [facingMode, startCamera, stopStream]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        stopStream();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, stopStream]);

  const handleClose = () => {
    stopStream();
    onClose();
  };

  const handleShutterCapture = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || cameraState !== "ready" || isCapturing) return;

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 960;
    if (width <= 0 || height <= 0) return;

    setIsCapturing(true);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      setIsCapturing(false);
      return;
    }

    const finalizeBlob = (blob: Blob | null) => {
      // Free WebKit canvas backing store immediately after capture
      canvas.width = 0;
      canvas.height = 0;
      setIsCapturing(false);
      if (!blob) return;
      const file = new File([blob], `stock-bill-${Date.now()}.jpg`, {
        type: "image/jpeg",
      });
      stopStream();
      onCapture(file);
    };

    try {
      ctx.drawImage(video, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            finalizeBlob(blob);
            return;
          }
          // iOS WebKit fallback when canvas.toBlob returns null under memory pressure
          try {
            const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
            const base64 = dataUrl.split(",")[1];
            if (!base64) {
              finalizeBlob(null);
              return;
            }
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) {
              bytes[i] = binary.charCodeAt(i);
            }
            finalizeBlob(new Blob([bytes], { type: "image/jpeg" }));
          } catch {
            finalizeBlob(null);
          }
        },
        "image/jpeg",
        0.9
      );
    } catch {
      finalizeBlob(null);
    }
  };

  const handlePickedFile = (file: File | undefined) => {
    if (!file) return;
    stopStream();
    onCapture(file);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bill-scanner-title"
      className="fixed inset-0 z-[80] bg-black/90 backdrop-blur-xs flex flex-col items-center justify-center p-0 sm:p-4"
      onClick={handleClose}
    >
      <div
        className="w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-lg bg-[#161215] text-white sm:rounded-2xl overflow-hidden shadow-2xl border border-white/10 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 flex items-center justify-between gap-2 bg-black/50 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary text-on-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">
                document_scanner
              </span>
            </div>
            <div className="min-w-0">
              <h3
                id="bill-scanner-title"
                className="text-[14.5px] font-bold text-white truncate"
              >
                สแกนบิลรับสินค้าด้วยกล้อง AI
              </h3>
              <p className="text-[11px] text-white/70 truncate">
                วางบิลให้ชัดในกรอบ แล้วกดถ่ายเพื่ออ่านรายการอัตโนมัติ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="ปิดกล้องสแกนบิล"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Hidden Native Fallbacks */}
        <input
          ref={fallbackCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            handlePickedFile(f);
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            handlePickedFile(f);
          }}
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* Viewfinder Area */}
        <div className="relative flex-1 min-h-[340px] sm:min-h-[420px] bg-black flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${
              cameraState === "ready" ? "opacity-100" : "opacity-0"
            }`}
          />

          {/* Framing Guide Overlay */}
          {cameraState === "ready" && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6">
              <div className="relative w-full max-w-[320px] aspect-[3/4] max-h-[82%] rounded-2xl border border-white/25 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-4 border-l-4 border-primary-fixed rounded-tl-xl" />
                <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-4 border-r-4 border-primary-fixed rounded-tr-xl" />
                <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-4 border-l-4 border-primary-fixed rounded-bl-xl" />
                <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-4 border-r-4 border-primary-fixed rounded-br-xl" />
              </div>
              <p className="mt-3 px-3 py-1 rounded-full bg-black/65 text-[11.5px] text-white/90 font-medium text-center">
                จัดบิลให้เห็นชื่อสินค้า จำนวน และราคาชัดเจน
              </p>
            </div>
          )}

          {/* Starting State */}
          {cameraState === "starting" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <span className="material-symbols-outlined text-[36px] text-primary-fixed animate-spin">
                progress_activity
              </span>
              <p className="text-[13px] text-white/85 font-medium">
                กำลังเปิดกล้อง...
              </p>
            </div>
          )}

          {/* Fallback Error State */}
          {cameraState === "error" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center">
              <div className="w-14 h-14 rounded-2xl bg-white/10 text-primary-fixed flex items-center justify-center">
                <span className="material-symbols-outlined text-[30px]">
                  no_photography
                </span>
              </div>
              <p className="text-[13.5px] text-white/90 font-medium max-w-xs leading-relaxed">
                {errorMessage}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => fallbackCameraInputRef.current?.click()}
                  className="h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer hover:brightness-110"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    photo_camera
                  </span>
                  <span>เปิดกล้องเครื่องถ่ายรูป</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="h-10 px-4 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    photo_library
                  </span>
                  <span>เลือกรูปบิลจากเครื่อง</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Camera Controls */}
        <div className="px-5 py-4 bg-black/80 border-t border-white/10 flex items-center justify-between gap-3 shrink-0 pb-safe">
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="h-11 px-3.5 rounded-xl bg-white/12 hover:bg-white/20 text-white text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[19px]">
              photo_library
            </span>
            <span>เลือกรูป</span>
          </button>

          <button
            type="button"
            disabled={cameraState !== "ready" || isCapturing}
            onClick={handleShutterCapture}
            aria-label="ถ่ายรูปบิลเพื่อสแกนด้วย AI"
            className="w-16 h-16 rounded-full border-4 border-white bg-primary hover:brightness-110 active:scale-95 transition-all flex items-center justify-center shadow-lg cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span className="material-symbols-outlined text-[28px] text-on-primary">
              {isCapturing ? "progress_activity" : "photo_camera"}
            </span>
          </button>

          <button
            type="button"
            disabled={cameraState === "starting"}
            onClick={() =>
              setFacingMode((prev) =>
                prev === "environment" ? "user" : "environment"
              )
            }
            aria-label="สลับกล้องหน้าหรือหลัง"
            className="h-11 px-3.5 rounded-xl bg-white/12 hover:bg-white/20 text-white text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <span className="material-symbols-outlined text-[19px]">
              flip_camera_ios
            </span>
            <span>สลับกล้อง</span>
          </button>
        </div>
      </div>
    </div>
  );
}
