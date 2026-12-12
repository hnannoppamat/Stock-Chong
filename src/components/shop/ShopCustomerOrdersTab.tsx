import { useCallback, useEffect, useState } from "react";
import {
  OrderStatus,
  PublicOrderShare,
  PublicShopProduct,
} from "../../types";
import {
  buildOrderShareUrl,
  isSafePublicImageUrl,
} from "../../utils/orderShare";
import { fetchPublicOrderShareViaRest } from "../../utils/publicFirestoreRest";
import { analyzeOrderShortage } from "../../utils/shortageAlert";
import { SavedCustomerOrder } from "./customerShopStorage";

interface ShopCustomerOrdersTabProps {
  orders: SavedCustomerOrder[];
  catalogProducts: PublicShopProduct[];
  lang: "th" | "zh";
  onReorderItems: (order: SavedCustomerOrder) => void;
  onGoToShop: () => void;
  onAskStaffAboutOrder: (orderId: string, prefillNote?: string) => void;
}

const STATUS_ORDER: OrderStatus[] = [
  "pending",
  "packing",
  "ready_to_ship",
  "shipping",
  "shipped",
];

function getStatusMeta(
  status: OrderStatus | "submitted",
  lang: "th" | "zh"
): { label: string; colorClass: string; icon: string; stepIndex: number } {
  const t = (th: string, zh: string) => (lang === "zh" ? zh : th);
  switch (status) {
    case "submitted":
      return {
        label: t("ส่งคำสั่งซื้อแล้ว (รอร้านรับออเดอร์)", "已下单（等待店铺接单）"),
        colorClass: "bg-primary-fixed/70 text-on-primary-fixed",
        icon: "schedule",
        stepIndex: 0,
      };
    case "pending":
      return {
        label: t("ร้านรับออเดอร์แล้ว · รอจัดของ", "店铺已接单 · 待配货"),
        colorClass: "bg-[#fff3d6] text-[#8a5300]",
        icon: "pending_actions",
        stepIndex: 1,
      };
    case "packing":
      return {
        label: t("กำลังจัดเตรียมและแพ็คสินค้า", "正在配货打包"),
        colorClass: "bg-[#e3f2ff] text-[#1755a3]",
        icon: "inventory_2",
        stepIndex: 2,
      };
    case "ready_to_ship":
      return {
        label: t("แพ็คเสร็จแล้ว · พร้อมจัดส่ง", "打包完成 · 待发货"),
        colorClass: "bg-[#ede9fe] text-[#5b21b6]",
        icon: "package_2",
        stepIndex: 3,
      };
    case "shipping":
      return {
        label: t("อยู่ระหว่างจัดส่งพัสดุ", "配送中"),
        colorClass: "bg-[#dbeafe] text-[#1d4ed8]",
        icon: "local_shipping",
        stepIndex: 4,
      };
    case "shipped":
      return {
        label: t("จัดส่งสำเร็จแล้ว", "已送达完成"),
        colorClass: "bg-[#dcfce7] text-[#15803d]",
        icon: "check_circle",
        stepIndex: 5,
      };
  }
}

export function ShopCustomerOrdersTab({
  orders,
  catalogProducts,
  lang,
  onReorderItems,
  onGoToShop,
  onAskStaffAboutOrder,
}: ShopCustomerOrdersTabProps) {
  const t = (th: string, zh: string) => (lang === "zh" ? zh : th);

  const [liveShares, setLiveShares] = useState<
    Record<string, PublicOrderShare | null>
  >({});
  const [refreshing, setRefreshing] = useState(false);
  const [copiedTrackingId, setCopiedTrackingId] = useState<string | null>(null);

  const refreshAllStatuses = useCallback(async () => {
    if (orders.length === 0) return;
    setRefreshing(true);
    try {
      const results = await Promise.all(
        orders.slice(0, 20).map(async (ord) => {
          const share = await fetchPublicOrderShareViaRest(ord.shareToken);
          return [ord.orderId, share] as const;
        })
      );
      setLiveShares((prev) => {
        const next = { ...prev };
        for (const [id, share] of results) {
          next[id] = share;
        }
        return next;
      });
    } finally {
      setRefreshing(false);
    }
  }, [orders]);

  useEffect(() => {
    void refreshAllStatuses();
  }, [refreshAllStatuses]);

  return (
    <section
      aria-label={t("ออเดอร์ของฉัน", "我的订单")}
      className="flex flex-col gap-3.5 max-w-3xl mx-auto w-full"
    >
      {/* Header Bar */}
      <div className="rounded-2xl border border-outline-variant/45 bg-white p-3.5 shadow-2xs flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[22px]">
              receipt_long
            </span>
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-on-surface truncate leading-tight">
              {t("ออเดอร์ของฉัน", "我的订单")}
            </h2>
            <p className="text-[11.5px] text-on-surface-variant tabular-nums">
              {orders.length > 0
                ? t(
                    `ทั้งหมด ${orders.length} รายการ · อัปเดตสถานะสดจากร้านค้า`,
                    `共 ${orders.length} 笔订单 · 实时同步店铺进度`
                  )
                : t(
                    "ติดตามสถานะการจัดเตรียมและเลขพัสดุได้ที่นี่",
                    "在此查看订单备货与物流状态"
                  )}
            </p>
          </div>
        </div>
        {orders.length > 0 && (
          <button
            type="button"
            onClick={() => void refreshAllStatuses()}
            disabled={refreshing}
            className="h-9 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
          >
            <span
              className={`material-symbols-outlined text-[16px] text-primary ${
                refreshing ? "animate-spin" : ""
              }`}
            >
              refresh
            </span>
            <span>{t("อัปเดตสถานะ", "刷新状态")}</span>
          </button>
        )}
      </div>

      {/* Empty State */}
      {orders.length === 0 ? (
        <div className="rounded-2xl border border-outline-variant/45 bg-surface-container-low/40 p-10 text-center flex flex-col items-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-primary-fixed/60 text-on-primary-fixed flex items-center justify-center">
            <span className="material-symbols-outlined text-[30px]">
              receipt_long
            </span>
          </div>
          <div>
            <p className="text-[15px] font-bold text-on-surface">
              {t("ยังไม่มีประวัติคำสั่งซื้อบนเครื่องนี้", "此设备暂无下单记录")}
            </p>
            <p className="text-[12.5px] text-on-surface-variant mt-1 max-w-sm">
              {t(
                "เมื่อคุณกดสั่งซื้อสินค้า ออเดอร์และสถานะการจัดส่งจะแสดงในหน้านี้อัตโนมัติ",
                "下单后，您的订单和实时发货进度会自动显示在这里"
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToShop}
            className="mt-1 h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              storefront
            </span>
            <span>{t("ไปเลือกซื้อสินค้า", "去选购商品")}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {orders.map((ord) => {
            const live = liveShares[ord.orderId];
            const currentStatus: OrderStatus | "submitted" =
              live?.status || "submitted";
            const statusMeta = getStatusMeta(currentStatus, lang);
            const activeStepIdx =
              currentStatus === "submitted"
                ? 0
                : STATUS_ORDER.indexOf(currentStatus) + 1;
            const trackUrl = buildOrderShareUrl(ord.shareToken);
            const displayItems =
              live?.items && live.items.length > 0 ? live.items : ord.items;
            const shortageReport = live?.items
              ? analyzeOrderShortage(live.items, live.totalThb ?? ord.totalThb)
              : null;

            return (
              <article
                key={ord.orderId}
                className={`rounded-2xl border bg-white p-4 shadow-2xs flex flex-col gap-3 ${
                  shortageReport?.hasShortage
                    ? "border-[#f59e0b]/80 ring-1 ring-[#f59e0b]/25"
                    : "border-outline-variant/45"
                }`}
              >
                {/* Top Row: Order ID, Date & Status Badge */}
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[14px] font-extrabold text-on-surface font-mono">
                        #{ord.orderId}
                      </span>
                      <span className="text-[11.5px] text-on-surface-variant">
                        · {ord.createdAtLabel}
                      </span>
                    </div>
                    <p className="text-[12px] text-on-surface-variant mt-0.5">
                      {t("ผู้สั่ง:", "下单人:")}{" "}
                      <span className="font-semibold text-on-surface">
                        {ord.customerName}
                      </span>
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1 shrink-0 ${statusMeta.colorClass}`}
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      {statusMeta.icon}
                    </span>
                    <span>{statusMeta.label}</span>
                  </span>
                </div>

                {/* Progress Steps Bar */}
                <div className="grid grid-cols-5 gap-1 pt-1">
                  {[
                    t("รับออเดอร์", "已接单"),
                    t("จัดของ", "配货中"),
                    t("พร้อมส่ง", "待发货"),
                    t("กำลังส่ง", "配送中"),
                    t("สำเร็จ", "已送达"),
                  ].map((label, idx) => {
                    const reached = activeStepIdx >= idx + 1;
                    return (
                      <div key={label} className="flex flex-col gap-1">
                        <div
                          className={`h-1.5 rounded-full transition-colors ${
                            reached ? "bg-primary" : "bg-surface-container-high"
                          }`}
                        />
                        <span
                          className={`text-[10px] text-center truncate ${
                            reached
                              ? "text-primary font-bold"
                              : "text-on-surface-variant/75"
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Shortage / Out-of-Stock Customer Alert Banner */}
                {shortageReport?.hasShortage && (
                  <div
                    role="alert"
                    className="rounded-xl bg-[#fffbeb] border border-[#f59e0b]/70 p-3 flex flex-col gap-2"
                  >
                    <div className="flex items-start gap-2">
                      <span className="material-symbols-outlined text-[19px] text-[#b45309] shrink-0 mt-0.5">
                        notification_important
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-bold text-[#92400e] leading-snug">
                          {t(
                            `แจ้งเตือนจากร้านค้า: มีสินค้าหมดหรือหยิบได้ไม่ครบ (${shortageReport.shortageItems.length} รายการ)`,
                            `店铺通知：有 ${shortageReport.shortageItems.length} 件商品缺货或配货不足`
                          )}
                        </p>
                        <p className="text-[11.5px] text-[#78350f] mt-0.5 leading-snug">
                          {t(
                            "สามารถทักแชทแจ้งเปลี่ยนสี/รุ่น หรือรับเฉพาะสินค้าที่มีได้เลยค่ะ",
                            "您可联系客服更换颜色/款式，或按现有数量发货"
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col gap-1 bg-white/85 rounded-lg px-2.5 py-2 border border-[#fde68a] text-[11.5px]">
                      {shortageReport.shortageItems.map((si, idx) => (
                        <div
                          key={`${ord.orderId}-short-${si.sku}-${idx}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="font-semibold text-on-surface truncate">
                            {si.name}
                            {si.colorName ? ` (${si.colorName})` : ""}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold shrink-0 tabular-nums text-[10.5px] ${
                              si.isOutOfStock
                                ? "bg-error-container text-error"
                                : "bg-[#fef3c7] text-[#92400e]"
                            }`}
                          >
                            {si.isOutOfStock
                              ? t(
                                  `หมด (0/${si.orderedQty})`,
                                  `缺货 (0/${si.orderedQty})`
                                )
                              : t(
                                  `ได้ ${si.pickedQty}/${si.orderedQty} · ขาด ${si.missingQty}`,
                                  `实配 ${si.pickedQty}/${si.orderedQty}`
                                )}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                      {shortageReport.deductedThb > 0 && (
                        <span className="text-[11.5px] font-bold text-[#92400e] tabular-nums">
                          {t(
                            `ยอดตามของที่ได้จริง: ฿${shortageReport.adjustedTotalThb.toLocaleString()}`,
                            `按实配金额：฿${shortageReport.adjustedTotalThb.toLocaleString()}`
                          )}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onAskStaffAboutOrder(
                            ord.orderId,
                            t(
                              `สอบถามเรื่องสินค้าไม่ครบ/หมด ในออเดอร์ #${ord.orderId} ค่ะ`,
                              `咨询订单 #${ord.orderId} 缺货/配货不足处理`
                            )
                          )
                        }
                        className="h-8 px-3 rounded-lg bg-[#b45309] hover:bg-[#92400e] text-white text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer ml-auto"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          chat
                        </span>
                        <span>
                          {t("ทักแชทแจ้งเปลี่ยนรุ่น / รับเท่าที่มี", "联系客服更换或按实发")}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Tracking Info when available */}
                {(live?.trackingCode || live?.courier || live?.carrierName) && (
                  <div className="rounded-xl bg-[#eef6ff] border border-[#bfdbfe] px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0 text-[12px]">
                      <span className="material-symbols-outlined text-[18px] text-[#1d4ed8] shrink-0">
                        local_shipping
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold text-[#1e3a8a] truncate">
                          {live.courier ||
                            live.carrierName ||
                            t("ขนส่งพัสดุ", "快递物流")}
                        </p>
                        {live.trackingCode && (
                          <p className="font-mono text-[12.5px] font-extrabold text-[#1d4ed8]">
                            {live.trackingCode}
                          </p>
                        )}
                      </div>
                    </div>
                    {live.trackingCode && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              live.trackingCode || ""
                            );
                            setCopiedTrackingId(ord.orderId);
                            window.setTimeout(() => setCopiedTrackingId(null), 1800);
                          } catch {
                            // ignore
                          }
                        }}
                        className="h-8 px-2.5 rounded-lg bg-white border border-[#93c5fd] text-[#1d4ed8] text-[11.5px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {copiedTrackingId === ord.orderId
                            ? "check"
                            : "content_copy"}
                        </span>
                        <span>
                          {copiedTrackingId === ord.orderId
                            ? t("คัดลอกแล้ว", "已复制")
                            : t("คัดลอกเลขพัสดุ", "复制单号")}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {/* Items Preview */}
                <div className="flex flex-col gap-1.5 border-t border-surface-container pt-2.5">
                  {displayItems.map((item, idx) => {
                    const matchedProd = catalogProducts.find(
                      (p) => p.sku === item.sku
                    );
                    const rawImg =
                      item.imageUrl ||
                      matchedProd?.thumbUrl ||
                      matchedProd?.imageUrl;
                    const img = isSafePublicImageUrl(rawImg)
                      ? rawImg
                      : undefined;
                    const liveItem =
                      live?.items && live.items[idx] ? live.items[idx] : undefined;
                    const isItemOut = Boolean(liveItem?.outOfStock);
                    const pickedQty =
                      typeof liveItem?.pickedQuantity === "number"
                        ? liveItem.pickedQuantity
                        : undefined;
                    const isItemPartial =
                      !isItemOut &&
                      typeof pickedQty === "number" &&
                      pickedQty > 0 &&
                      pickedQty < item.quantity;

                    return (
                      <div
                        key={`${ord.orderId}-${item.sku}-${item.colorName || idx}`}
                        className="flex items-center justify-between gap-2 text-[12.5px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {img ? (
                            <img
                              src={img}
                              alt={item.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-lg object-cover border border-outline-variant/35 shrink-0 bg-surface-container-low"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-lg bg-surface-container-low border border-outline-variant/35 flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined text-[16px] text-on-surface-variant">
                                shopping_bag
                              </span>
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-on-surface truncate leading-tight">
                              {item.name}
                            </p>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-[11px] text-on-surface-variant truncate">
                                {item.sku}
                                {item.colorName ? ` · ${item.colorName}` : ""} · x
                                {item.quantity}
                              </p>
                              {isItemOut && (
                                <span className="px-1.5 py-0.2 rounded bg-error-container text-error text-[10px] font-bold">
                                  {t("สินค้าหมด", "缺货")}
                                </span>
                              )}
                              {isItemPartial && (
                                <span className="px-1.5 py-0.2 rounded bg-[#fef3c7] text-[#92400e] text-[10px] font-bold tabular-nums">
                                  {t(
                                    `ได้ ${pickedQty}/${item.quantity}`,
                                    `实配 ${pickedQty}/${item.quantity}`
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`font-bold tabular-nums shrink-0 ${
                            isItemOut
                              ? "text-on-surface-variant line-through"
                              : "text-on-surface"
                          }`}
                        >
                          ฿{(item.quantity * item.unitPriceThb).toLocaleString()}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Footer: Total + Actions */}
                <div className="pt-2.5 border-t border-surface-container flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <span className="text-[11px] text-on-surface-variant block">
                      {t("ยอดรวมสุทธิ", "订单总额")}
                    </span>
                    <span className="text-[17px] font-extrabold text-primary tabular-nums">
                      ฿{(live?.totalThb ?? ord.totalThb).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onAskStaffAboutOrder(ord.orderId)}
                      className="h-9 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface flex items-center gap-1 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px] text-primary">
                        chat
                      </span>
                      <span>{t("ถามร้าน", "咨询客服")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onReorderItems(ord)}
                      className="h-9 px-3 rounded-xl bg-primary-fixed/65 hover:bg-primary-fixed text-on-primary-fixed text-[12px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px]">
                        add_shopping_cart
                      </span>
                      <span>{t("สั่งซ้ำ", "再次购买")}</span>
                    </button>
                    <a
                      href={trackUrl}
                      className="h-9 px-3 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[12px] font-bold inline-flex items-center gap-1"
                    >
                      <span>{t("รายละเอียด", "查看详情")}</span>
                      <span className="material-symbols-outlined text-[15px]">
                        arrow_forward
                      </span>
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
