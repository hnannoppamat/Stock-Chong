import React from "react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isQuotaError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "", isQuotaError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || "เกิดข้อผิดพลาดที่ไม่คาดคิด";
    let displayMsg = raw;
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed.error) {
        displayMsg = `${parsed.error}${parsed.path ? ` (${parsed.operationType}: ${parsed.path})` : ""}`;
      }
    } catch {
      // plain string message
    }
    const isQuotaError = displayMsg.toLowerCase().includes("quota exceeded");
    return {
      hasError: true,
      message: displayMsg,
      isQuotaError,
    };
  }

  componentDidCatch(error: Error) {
    console.error("Application ErrorBoundary caught:", error);
  }

  handleResetAndReload = () => {
    if (typeof window !== "undefined") {
      if (typeof window.__DENEW_RESET_CACHES__ === "function") {
        window.__DENEW_RESET_CACHES__();
        return;
      }
      const tasks: Promise<unknown>[] = [];
      if ("serviceWorker" in navigator && navigator.serviceWorker.getRegistrations) {
        tasks.push(
          navigator.serviceWorker
            .getRegistrations()
            .then((regs) =>
              Promise.all(regs.map((r) => r.unregister().catch(() => {})))
            )
            .catch(() => {})
        );
      }
      if ("caches" in window && window.caches.keys) {
        tasks.push(
          window.caches
            .keys()
            .then((keys) =>
              Promise.all(keys.map((k) => window.caches.delete(k).catch(() => {})))
            )
            .catch(() => {})
        );
      }
      void Promise.all(tasks).finally(() => {
        window.location.reload();
      });
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen min-h-[100dvh] bg-surface text-on-surface flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-surface-container-lowest rounded-2xl p-6 shadow-md border border-outline-variant/40 flex flex-col gap-4 text-center">
            <div className="w-12 h-12 rounded-full bg-error-container text-on-error-container flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-[26px]">error</span>
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="text-[18px] font-semibold text-on-surface">
                {this.state.isQuotaError
                  ? "ใช้งานเกินโควตาฐานข้อมูลวันนี้"
                  : "ไม่สามารถเปิดหน้านี้ได้ชั่วคราว"}
              </h2>
              <p className="text-[13px] text-on-surface-variant break-words">
                {this.state.isQuotaError
                  ? "โควตาการใช้งานฟรีรายวันของ Firestore เต็มแล้ว ระบบจะรีเซ็ตในวันถัดไป"
                  : this.state.message}
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  this.setState({ hasError: false, message: "", isQuotaError: false })
                }
                className="flex-1 h-11 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface font-semibold text-[14px] cursor-pointer"
              >
                ลองใหม่อีกครั้ง
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="flex-1 h-11 rounded-xl bg-primary text-on-primary font-semibold text-[14px] cursor-pointer"
              >
                ล้างแคชและโหลดใหม่
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
