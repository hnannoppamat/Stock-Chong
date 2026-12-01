import { useCallback, useEffect, useRef, useState } from "react";

interface OwnerPinModalProps {
  ownerPin: string;
  ownerName: string;
  onSuccess: () => void;
  onClose: () => void;
  onNotify?: (msg: string, icon?: string) => void;
}

export function OwnerPinModal({
  ownerPin,
  ownerName,
  onSuccess,
  onClose,
  onNotify,
}: OwnerPinModalProps) {
  const [pinInput, setPinInput] = useState("");
  const [isChecking, setIsChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    "กรอกรหัสผ่าน 4 หลักเพื่อเข้าโหมดเจ้าของร้าน"
  );
  const [statusType, setStatusType] = useState<
    "neutral" | "info" | "success" | "error"
  >("neutral");

  const timersRef = useRef<number[]>([]);
  const pinRef = useRef("");

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const submitPinCandidate = useCallback(
    (candidate: string) => {
      setIsChecking(true);
      setStatusMessage("กำลังตรวจสอบรหัสผ่าน...");
      setStatusType("info");

      const checkTimer = window.setTimeout(() => {
        if (candidate === ownerPin) {
          setStatusMessage("ปลดล็อกโหมดเจ้าของร้านสำเร็จ");
          setStatusType("success");
          const doneTimer = window.setTimeout(() => {
            onSuccess();
          }, 260);
          timersRef.current.push(doneTimer);
        } else {
          setStatusMessage("รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง");
          setStatusType("error");
          onNotify?.("รหัสผ่านเจ้าของร้านไม่ถูกต้อง", "error");
          const resetTimer = window.setTimeout(() => {
            pinRef.current = "";
            setPinInput("");
            setIsChecking(false);
          }, 550);
          timersRef.current.push(resetTimer);
        }
      }, 180);

      timersRef.current.push(checkTimer);
    },
    [ownerPin, onSuccess, onNotify]
  );

  const handleDigitPress = useCallback(
    (digit: string) => {
      if (isChecking || pinRef.current.length >= 4) return;
      if (statusType === "error" || statusType === "info") {
        setStatusMessage("กรอกรหัสผ่าน 4 หลักเพื่อเข้าโหมดเจ้าของร้าน");
        setStatusType("neutral");
      }
      const next = pinRef.current + digit;
      pinRef.current = next;
      setPinInput(next);
      if (next.length === 4) {
        submitPinCandidate(next);
      }
    },
    [isChecking, statusType, submitPinCandidate]
  );

  const handleBackspace = useCallback(() => {
    if (isChecking || pinRef.current.length === 0) return;
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    setPinInput(next);
  }, [isChecking]);

  const handleClear = useCallback(() => {
    if (isChecking) return;
    pinRef.current = "";
    setPinInput("");
    setStatusMessage("กรอกรหัสผ่าน 4 หลักเพื่อเข้าโหมดเจ้าของร้าน");
    setStatusType("neutral");
  }, [isChecking]);

  const handleForgotPin = () => {
    if (isChecking) return;
    setStatusMessage("กรุณาติดต่อเจ้าของร้านเพื่อขอรหัสผ่าน 4 หลัก");
    setStatusType("info");
    onNotify?.("กรุณาติดต่อเจ้าของร้านเพื่อขอรหัสผ่าน", "key");
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (isChecking) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigitPress(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleBackspace();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleDigitPress, handleBackspace, isChecking, onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-pin-modal-title"
      className="fixed inset-0 z-[70] bg-on-surface/50 backdrop-blur-[3px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[360px] bg-surface-container-lowest rounded-2xl shadow-2xl border border-outline-variant/50 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 pt-4 pb-3 border-b border-surface-container flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined material-symbols-filled text-[20px]">
                admin_panel_settings
              </span>
            </div>
            <div className="min-w-0">
              <h2
                id="owner-pin-modal-title"
                className="text-[15.5px] font-bold text-on-surface truncate"
              >
                เข้าโหมดเจ้าของร้าน
              </h2>
              <p className="text-[11px] text-on-surface-variant truncate">
                {ownerName || "เจ้าของร้าน"} · ยืนยันรหัส PIN 4 หลัก
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างกรอกรหัสผ่าน"
            title="ปิดหน้าต่าง"
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-1 text-[12px] font-semibold transition-colors cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
        </div>

        {/* PIN Body */}
        <div className="px-5 py-5 flex flex-col items-center gap-4">
          <p
            aria-live="polite"
            className={`text-[12.5px] text-center min-h-[18px] transition-colors ${
              statusType === "success"
                ? "text-secondary font-semibold"
                : statusType === "error"
                  ? "text-error font-semibold"
                  : statusType === "info"
                    ? "text-primary font-medium"
                    : "text-on-surface-variant"
            }`}
          >
            {statusMessage}
          </p>

          {/* 4-Digit PIN Dots */}
          <div
            aria-label="รหัสผ่าน 4 หลัก"
            className="flex items-center justify-center gap-4 py-1"
          >
            {[0, 1, 2, 3].map((idx) => {
              const isFilled = idx < pinInput.length;
              return (
                <span
                  key={idx}
                  className={`w-4 h-4 rounded-full transition-all duration-150 ${
                    statusType === "error" && isFilled
                      ? "bg-error scale-110"
                      : statusType === "success" && isFilled
                        ? "bg-secondary scale-110"
                        : isFilled
                          ? "bg-primary scale-110"
                          : "bg-surface-container-highest"
                  }`}
                />
              );
            })}
          </div>

          {/* Numeric Keypad */}
          <div className="grid grid-cols-3 gap-2.5 w-full max-w-[268px] pt-1">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={isChecking}
                onClick={() => handleDigitPress(digit)}
                className="h-13 rounded-xl bg-surface-container-low text-on-surface text-[21px] font-semibold flex items-center justify-center active:scale-95 active:bg-primary-fixed active:text-on-primary-fixed transition-all duration-150 cursor-pointer hover:bg-surface-container disabled:opacity-60"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              disabled={isChecking}
              aria-label="ล้างรหัส"
              onClick={handleClear}
              className="h-13 rounded-xl bg-surface-container-low text-on-surface-variant text-[13px] font-semibold flex items-center justify-center active:scale-95 transition-all duration-150 cursor-pointer hover:bg-surface-container disabled:opacity-60"
            >
              ล้าง
            </button>

            <button
              type="button"
              disabled={isChecking}
              onClick={() => handleDigitPress("0")}
              className="h-13 rounded-xl bg-surface-container-low text-on-surface text-[21px] font-semibold flex items-center justify-center active:scale-95 active:bg-primary-fixed active:text-on-primary-fixed transition-all duration-150 cursor-pointer hover:bg-surface-container disabled:opacity-60"
            >
              0
            </button>

            <button
              type="button"
              disabled={isChecking}
              aria-label="ลบตัวเลข"
              onClick={handleBackspace}
              className="h-13 rounded-xl bg-surface-container-low text-on-surface-variant flex items-center justify-center active:scale-95 transition-all duration-150 cursor-pointer hover:bg-surface-container disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-[22px]">
                backspace
              </span>
            </button>
          </div>

          <div className="flex items-center justify-between w-full pt-1 border-t border-surface-container">
            <button
              type="button"
              onClick={handleForgotPin}
              className="text-[12px] font-medium text-primary py-1.5 px-2.5 rounded-lg hover:bg-primary-fixed/30 transition-colors cursor-pointer"
            >
              ลืมรหัสผ่าน?
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-[12px] font-semibold text-on-surface-variant hover:text-on-surface py-1.5 px-3 rounded-lg hover:bg-surface-container transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
