import { useCallback, useEffect, useState } from "react";
import { OrderStatus, PublicOrderShare } from "../types";
import { fetchPublicOrderShareViaRest } from "../utils/publicFirestoreRest";
import {
  buildOrderShareTitle,
  fetchPublicOrderShareFromServer,
  formatOrderOwnerLabel,
  getPublicShippingLabel,
  isSafePublicImageUrl,
  isValidShareToken,
  PUBLIC_STATUS_META,
} from "../utils/orderShare";
import { analyzeOrderShortage } from "../utils/shortageAlert";
import { ResilientImage } from "./ResilientImage";

interface PublicOrderStatusViewProps {
  shareToken: string;
  initialShare?: PublicOrderShare | null;
  isPreview?: boolean;
  onClosePreview?: () => void;
}

const TIMELINE_STEPS: {
  status: OrderStatus;
  label: string;
  icon: string;
}[] = [
  { status: "pending", label: "รอยืนยัน", icon: "receipt_long" },
  { status: "packing", label: "กำลังแพ็ค", icon: "inventory_2" },
  { status: "ready_to_ship", label: "รอจัดส่ง", icon: "outbox" },
  { status: "shipping", label: "กำลังจัดส่ง", icon: "local_shipping" },
  { status: "shipped", label: "จัดส่งแล้ว", icon: "task_alt" },
];

export function PublicOrderStatusView({
  shareToken,
  initialShare = null,
  isPreview = false,
  onClosePreview,
}: PublicOrderStatusViewProps) {
  const [share, setShare] = useState<PublicOrderShare | null>(initialShare);
  const [loading, setLoading] = useState<boolean>(!initialShare);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [copiedTracking, setCopiedTracking] = useState<boolean>(false);
  const [isLiveCloud, setIsLiveCloud] = useState<boolean>(false);

  const loadOrderShare = useCallback(
    async (silent = false) => {
      if (!isValidShareToken(shareToken)) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      if (!silent) setRefreshing(true);
      try {
        // 1. Lightweight direct Firestore REST read (zero 1.5 MB Firebase SDK bundle!)
        const fromCloud = await fetchPublicOrderShareViaRest(shareToken);
        if (fromCloud) {
          setShare(fromCloud);
          setIsLiveCloud(true);
          setNotFound(false);
          return;
        }
        // 2. Fallback to Express server endpoint
        const fromServer = await fetchPublicOrderShareFromServer(shareToken);
        if (fromServer) {
          setShare(fromServer);
          setIsLiveCloud(false);
          setNotFound(false);
          return;
        }
        if (!initialShare) {
          setShare((prev) => {
            if (!prev) setNotFound(true);
            return prev;
          });
        }
      } finally {
        setLoading(false);
        if (!silent) setRefreshing(false);
      }
    },
    [shareToken, initialShare]
  );

  const loadFromServer = loadOrderShare;

  useEffect(() => {
    if (initialShare) {
      setShare(initialShare);
      setLoading(false);
      setNotFound(false);
    }
  }, [initialShare]);

  useEffect(() => {
    if (!isValidShareToken(shareToken)) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    void loadOrderShare(true);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void loadOrderShare(true);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadOrderShare(true);
      }
    }, 25_000);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(intervalId);
    };
  }, [shareToken, loadOrderShare]);

  useEffect(() => {
    if (!share || isPreview) return;
    const prevTitle = document.title;
    document.title = `${buildOrderShareTitle(share.customerName, share.orderId)} · ร้านจง Dénew Bag Store`;
    return () => {
      document.title = prevTitle;
    };
  }, [share, isPreview]);

  const handleCopyTracking = async () => {
    if (!share?.trackingCode) return;
    try {
      await navigator.clipboard.writeText(share.trackingCode);
      setCopiedTracking(true);
      setTimeout(() => setCopiedTracking(false), 2000);
    } catch {
      // Clipboard fallback not available
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-6 text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-primary-fixed text-primary flex items-center justify-center">
          <span className="material-symbols-outlined text-[26px]">
            local_shipping
          </span>
        </div>
        <p className="text-[15px] font-semibold text-on-surface">
          กำลังโหลดสถานะคำสั่งซื้อ...
        </p>
        <p className="text-[12px] text-on-surface-variant">
          โปรดรอสักครู่ ระบบกำลังดึงข้อมูลล่าสุดจากร้านค้า
        </p>
      </div>
    );
  }

  if (notFound || !share) {
    return (
      <div className="min-h-screen bg-surface flex flex-col items-center justify-center p-6 text-center">
        <div className="w-full max-w-md bg-surface-container-lowest border border-outline-variant/45 rounded-2xl p-6 shadow-sm flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-error-container/60 text-error flex items-center justify-center">
            <span className="material-symbols-outlined text-[30px]">
              receipt_long
            </span>
          </div>
          <h1 className="text-[18px] font-bold text-on-surface">
            ไม่พบข้อมูลคำสั่งซื้อนี้
          </h1>
          <p className="text-[13px] text-on-surface-variant leading-relaxed">
            ลิงก์ตรวจสอบสถานะอาจไม่ถูกต้อง หมดอายุ หรือออเดอร์นี้ถูกลบออกจากระบบแล้ว กรุณาติดต่อร้านค้าเพื่อขอลิงก์ใหม่อีกครั้ง
          </p>
          <div className="flex items-center gap-2 mt-2">
            <button
              type="button"
              onClick={() => void loadFromServer(false)}
              className="h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[17px]">
                refresh
              </span>
              <span>ลองใหม่อีกครั้ง</span>
            </button>
            {isPreview && onClosePreview && (
              <button
                type="button"
                onClick={onClosePreview}
                className="h-10 px-4 rounded-xl bg-surface-container text-on-surface text-[13px] font-semibold cursor-pointer"
              >
                ปิดตัวอย่าง
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const statusMeta = PUBLIC_STATUS_META[share.status];
  const currentStepIdx = statusMeta.stepIndex;
  const totalQty = share.items.reduce((sum, item) => sum + item.quantity, 0);
  const getPublicPickedQty = (item: PublicOrderShare["items"][number]) => {
    if (item.outOfStock) return 0;
    if (typeof item.pickedQuantity === "number") {
      return Math.max(0, Math.min(item.quantity, item.pickedQuantity));
    }
    return item.picked ? item.quantity : 0;
  };
  const isShippedOrReady =
    share.status === "shipped" ||
    share.status === "shipping" ||
    share.status === "ready_to_ship";
  const outOfStockItemsCount = share.items.filter((item) =>
    Boolean(item.outOfStock)
  ).length;
  const unpickedItemsCount = isShippedOrReady
    ? 0
    : share.items.filter(
        (item) => !item.outOfStock && getPublicPickedQty(item) === 0
      ).length;
  const checkedItemsCount = Math.max(0, share.items.length - unpickedItemsCount);
  const pickPercent =
    share.items.length > 0
      ? Math.round((checkedItemsCount / share.items.length) * 100)
      : 0;
  const shippingLabel = getPublicShippingLabel(
    share.shippingOption,
    share.carrierName,
    share.courier
  );
  const shortageReport = analyzeOrderShortage(share.items, share.totalThb);

  return (
    <div className="min-h-screen bg-surface text-on-surface pb-12">
      {/* Top Preview Banner (only when shop owner previews inside the app) */}
      {isPreview && onClosePreview && (
        <div className="sticky top-0 z-30 bg-on-surface text-surface px-4 py-2.5 flex items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2 text-[12px] font-medium min-w-0">
            <span className="material-symbols-outlined text-[17px] text-primary-fixed shrink-0">
              visibility
            </span>
            <span className="truncate">
              มุมมองตัวอย่างหน้าตรวจสอบสถานะที่ลูกค้าจะเห็นผ่านเบราว์เซอร์
            </span>
          </div>
          <button
            type="button"
            onClick={onClosePreview}
            className="h-8 px-3 rounded-lg bg-surface-container-lowest text-on-surface text-[12px] font-bold shrink-0 cursor-pointer hover:opacity-90"
          >
            กลับหน้าจัดการร้าน
          </button>
        </div>
      )}

      {/* Store Brand Header */}
      <header className="bg-surface-container-lowest border-b border-outline-variant/35">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-primary text-on-primary flex items-center justify-center shadow-xs shrink-0">
              <span className="material-symbols-outlined text-[24px]">
                shopping_bag
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-primary uppercase tracking-wide">
                ตรวจสอบสถานะคำสั่งซื้อ
              </p>
              <h1 className="text-[17px] font-bold text-on-surface truncate">
                {share.storeName}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadFromServer(false)}
            disabled={refreshing}
            className="h-9 px-3 rounded-xl bg-surface-container-low border border-outline-variant/45 text-[12px] font-semibold text-on-surface-variant hover:text-primary flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <span
              className={`material-symbols-outlined text-[16px] ${
                refreshing ? "animate-spin" : ""
              }`}
            >
              refresh
            </span>
            <span>อัปเดต</span>
          </button>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 pt-4 flex flex-col gap-4">
        {/* Order Identity & Current Status Hero Card */}
        <section className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-primary">
                  <span className="material-symbols-outlined text-[16px]">
                    person
                  </span>
                  <span>ออเดอร์ของ{formatOrderOwnerLabel(share.customerName)}</span>
                </span>
                {isLiveCloud && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container text-[10.5px] font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-secondary" />
                    <span>อัปเดตเรียลไทม์</span>
                  </span>
                )}
              </div>
              <p className="text-[19px] font-bold text-on-surface tabular-nums mt-0.5">
                ออเดอร์ #{share.orderId}
              </p>
              <p className="text-[12.5px] text-on-surface-variant mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span>สั่งเมื่อ {share.createdAtLabel}</span>
              </p>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-[11px] text-on-surface-variant">ยอดสุทธิ</p>
              <p className="text-[22px] font-bold text-primary tabular-nums leading-tight">
                ฿{share.totalThb.toLocaleString()}
              </p>
            </div>
          </div>

          {/* Current Status Banner */}
          <div
            className={`rounded-xl p-3.5 border flex items-start gap-3 ${
              share.status === "shipped"
                ? "bg-secondary-container/50 border-secondary/35 text-on-secondary-container"
                : "bg-primary-fixed/40 border-primary/30 text-on-surface"
            }`}
          >
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                share.status === "shipped"
                  ? "bg-secondary text-on-secondary"
                  : "bg-primary text-on-primary"
              }`}
            >
              <span className="material-symbols-outlined text-[22px]">
                {statusMeta.icon}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-md bg-surface-container-lowest/80 text-primary text-[10.5px] font-bold tabular-nums">
                  ขั้นตอนที่ {currentStepIdx + 1} / {TIMELINE_STEPS.length}
                </span>
              </div>
              <p className="text-[14.5px] font-bold leading-snug mt-1">
                {statusMeta.label}
              </p>
              <p className="text-[12px] opacity-85 mt-0.5 leading-relaxed">
                {statusMeta.description}
              </p>
              {share.status === "packing" && (
                <div className="mt-2.5 flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
                    <span>
                      ตรวจเช็กแล้ว {checkedItemsCount}/{share.items.length} รายการ
                    </span>
                    <span>
                      {unpickedItemsCount > 0
                        ? `รอหยิบอีก ${unpickedItemsCount} รายการ`
                        : outOfStockItemsCount > 0
                          ? `ตรวจเช็กครบแล้ว (หมด ${outOfStockItemsCount} รายการ)`
                          : "หยิบครบทุกรายการแล้ว"}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-black/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-300"
                      style={{ width: `${pickPercent}%` }}
                    />
                  </div>
                </div>
              )}
              <p className="text-[11px] opacity-70 mt-1.5 tabular-nums">
                อัปเดตล่าสุด: {share.updatedAtLabel}
              </p>
            </div>
          </div>

          {/* 5-Step Visual Progress Stepper */}
          <div className="pt-1">
            <div className="grid grid-cols-5 gap-1 relative">
              {TIMELINE_STEPS.map((step, idx) => {
                const isDone = idx < currentStepIdx;
                const isActive = idx === currentStepIdx;
                return (
                  <div
                    key={step.status}
                    className="flex flex-col items-center text-center gap-1.5 relative"
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center border-2 transition-colors ${
                        isDone
                          ? "bg-secondary border-secondary text-on-secondary"
                          : isActive
                            ? "bg-primary border-primary text-on-primary shadow-sm ring-4 ring-primary/15"
                            : "bg-surface-container-low border-outline-variant/50 text-on-surface-variant"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {isDone ? "check" : step.icon}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] leading-tight ${
                        isActive
                          ? "font-bold text-primary"
                          : isDone
                            ? "font-semibold text-secondary"
                            : "font-medium text-on-surface-variant"
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Prominent Shortage / Out-of-Stock Alert for Customer */}
        {shortageReport.hasShortage && (
          <section
            role="alert"
            className="rounded-2xl border-2 border-[#f59e0b]/70 bg-[#fffbeb] p-4 shadow-xs flex flex-col gap-2.5"
          >
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#fef3c7] text-[#b45309] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[21px]">
                  notification_important
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-[14.5px] font-bold text-[#92400e] leading-snug">
                  แจ้งเตือนจากทางร้าน: มีรายการสินค้าหมดหรือหยิบได้ไม่ครบ (
                  {shortageReport.shortageItems.length} รายการ)
                </h2>
                <p className="text-[12px] text-[#78350f] mt-0.5 leading-relaxed">
                  ทางร้านกำลังจัดเตรียมออเดอร์และพบรายการที่ไม่ครบตามจำนวนที่สั่ง สามารถแจ้งร้านเพื่อเปลี่ยนสี/รุ่น หรือรับเฉพาะสินค้าที่มีได้เลยค่ะ
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-white/90 border border-[#fde68a] divide-y divide-[#fef3c7]">
              {shortageReport.shortageItems.map((si, idx) => (
                <div
                  key={`${si.sku}-${si.colorName || idx}`}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-[12.5px]"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-on-surface truncate">
                      {si.name}
                      {si.colorName ? ` (สี${si.colorName})` : ""}
                    </p>
                    <p className="text-[11px] font-mono text-on-surface-variant">
                      {si.sku}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold shrink-0 tabular-nums ${
                      si.isOutOfStock
                        ? "bg-error-container text-error"
                        : "bg-[#fef3c7] text-[#92400e]"
                    }`}
                  >
                    {si.isOutOfStock
                      ? `สินค้าหมด (0/${si.orderedQty})`
                      : `ได้ ${si.pickedQty}/${si.orderedQty} · ขาด ${si.missingQty}`}
                  </span>
                </div>
              ))}
            </div>

            {shortageReport.deductedThb > 0 && (
              <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5 text-[12.5px] text-[#78350f] tabular-nums">
                <span>
                  ยอดเดิม ฿{shortageReport.originalTotalThb.toLocaleString()} (หักออก{" "}
                  ฿{shortageReport.deductedThb.toLocaleString()})
                </span>
                <span className="font-extrabold text-[14px] text-[#92400e]">
                  ยอดตามของที่ได้จริง: ฿
                  {shortageReport.adjustedTotalThb.toLocaleString()}
                </span>
              </div>
            )}
          </section>
        )}

        {/* Shipping & Tracking Details Card */}
        {(shippingLabel || share.trackingCode || share.deliveryConfirmedAt) && (
          <section className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-4 shadow-xs flex flex-col gap-3">
            <div className="flex items-center gap-2 text-[14px] font-bold text-on-surface">
              <span className="material-symbols-outlined text-[19px] text-secondary">
                local_shipping
              </span>
              <span>ข้อมูลการจัดส่งและเลขพัสดุ</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {shippingLabel && (
                <div className="rounded-xl bg-surface-container-low p-3 border border-outline-variant/30">
                  <p className="text-[11px] text-on-surface-variant">
                    ช่องทางการจัดส่ง
                  </p>
                  <p className="text-[13.5px] font-semibold text-on-surface mt-0.5">
                    {shippingLabel}
                  </p>
                </div>
              )}

              {share.trackingCode && (
                <div className="rounded-xl bg-secondary-container/40 p-3 border border-secondary/30 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-on-secondary-container/80">
                      เลขพัสดุ (Tracking)
                    </p>
                    <p className="text-[14px] font-mono font-bold text-on-secondary-container truncate mt-0.5">
                      {share.trackingCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyTracking()}
                    className="h-8 px-2.5 rounded-lg bg-surface-container-lowest border border-secondary/35 text-secondary text-[11.5px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer hover:bg-secondary hover:text-on-secondary transition-colors"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      {copiedTracking ? "check" : "content_copy"}
                    </span>
                    <span>{copiedTracking ? "คัดลอกแล้ว" : "คัดลอก"}</span>
                  </button>
                </div>
              )}
            </div>

            {share.deliveryConfirmedAt && (
              <div className="rounded-xl bg-secondary-container/30 border border-secondary/25 px-3 py-2 text-[12px] text-on-secondary-container flex items-center gap-2">
                <span className="material-symbols-outlined text-[17px] text-secondary shrink-0">
                  verified
                </span>
                <span>
                  ยืนยันการส่งมอบแล้ว ({share.deliveryConfirmedAt})
                  {share.deliveryMethod === "cash" ? " · ชำระเงินสดแล้ว" : ""}
                </span>
              </div>
            )}
          </section>
        )}

        {/* Itemized Order List */}
        <section className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-4 shadow-xs flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-[14px] font-bold text-on-surface">
              <span className="material-symbols-outlined text-[19px] text-primary">
                shopping_bag
              </span>
              <span>
                รายการสินค้า ({share.items.length} รายการ · {totalQty} ชิ้น)
              </span>
            </div>
            <span className="text-[11.5px] font-semibold text-on-surface-variant tabular-nums">
              ตรวจเช็กแล้ว {checkedItemsCount}/{share.items.length}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {share.items.map((item, idx) => {
              const lineTotal = item.quantity * item.unitPriceThb;
              return (
                <div
                  key={`${idx}-${item.sku}`}
                  className="flex items-center gap-3 p-2.5 rounded-xl bg-surface-container-low/75 border border-outline-variant/30"
                >
                  {isSafePublicImageUrl(item.imageUrl) ? (
                    <ResilientImage
                      src={item.imageUrl}
                      alt={item.name}
                      className="w-12 h-12 rounded-lg object-cover bg-surface-container shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined text-[20px]">
                        shopping_bag
                      </span>
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <p className="text-[13.5px] font-semibold text-on-surface truncate">
                      {item.name}
                    </p>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11.5px] text-on-surface-variant">
                      <span className="font-mono">{item.sku}</span>
                      {item.colorName && (
                        <span className="inline-flex items-center gap-1 text-on-surface font-medium">
                          <span>·</span>
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                            style={{ backgroundColor: item.colorHex || "#94a3b8" }}
                          />
                          <span>สี{item.colorName}</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      {share.status !== "pending" &&
                        (() => {
                          const isShippedOrReady =
                            share.status === "shipped" ||
                            share.status === "shipping" ||
                            share.status === "ready_to_ship";
                          const qtyPicked = getPublicPickedQty(item);
                          const isOut = Boolean(item.outOfStock);
                          const isPartial =
                            !isOut && qtyPicked > 0 && qtyPicked < item.quantity;
                          const isDone =
                            isShippedOrReady || (!isOut && qtyPicked >= item.quantity);

                          return (
                            <span
                              className={`inline-flex items-center gap-0.5 text-[10.5px] font-semibold tabular-nums ${
                                isOut
                                  ? "text-error"
                                  : isPartial
                                    ? "text-amber-700"
                                    : isDone
                                      ? "text-secondary"
                                      : "text-on-surface-variant"
                              }`}
                            >
                              <span className="material-symbols-outlined text-[13px]">
                                {isOut
                                  ? "block"
                                  : isPartial
                                    ? "warning"
                                    : isDone
                                      ? "check_circle"
                                      : "schedule"}
                              </span>
                              <span>
                                {isOut
                                  ? "สินค้าหมด"
                                  : isPartial
                                    ? `หยิบแล้วบางส่วน (${qtyPicked}/${item.quantity} ชิ้น)`
                                    : isDone
                                      ? "หยิบและจัดเตรียมเรียบร้อย"
                                      : "รอหยิบ · กำลังจัดเตรียม"}
                              </span>
                            </span>
                          );
                        })()}
                    </div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-[12px] text-on-surface-variant">
                      ฿{item.unitPriceThb.toLocaleString()} x {item.quantity}
                    </p>
                    <p className="text-[14px] font-bold text-on-surface mt-0.5">
                      ฿{lineTotal.toLocaleString()}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Summary Footer */}
          <div className="pt-3 mt-1 border-t border-outline-variant/35 flex items-center justify-between">
            <span className="text-[13.5px] font-semibold text-on-surface-variant">
              ยอดรวมทั้งหมด ({totalQty} ชิ้น)
            </span>
            <span className="text-[20px] font-bold text-primary tabular-nums">
              ฿{share.totalThb.toLocaleString()}
            </span>
          </div>
        </section>

        <p className="text-center text-[11.5px] text-on-surface-variant pt-1">
          หน้านี้แสดงเฉพาะข้อมูลสรุปและสถานะการจัดส่งของคำสั่งซื้อ #{share.orderId}
        </p>
      </main>
    </div>
  );
}
