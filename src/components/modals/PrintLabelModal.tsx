import { Order, ProductItem } from "../../types";
import { resolveOrderItemImage } from "../../utils/orderItemImage";
import { ResilientImage } from "../ResilientImage";

interface PrintLabelModalProps {
  order: Order;
  products?: ProductItem[];
  onClose: () => void;
  onPrinted: (orderId: string) => void;
}

export function PrintLabelModal({
  order,
  products,
  onClose,
  onPrinted,
}: PrintLabelModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 bg-inverse-surface/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-surface-container-lowest rounded-2xl p-5 shadow-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-surface-container">
          <h3 className="text-[15px] font-semibold text-on-surface flex items-center gap-1.5">
            <span className="material-symbols-outlined text-primary text-[20px]">
              print
            </span>
            <span>ตัวอย่างใบปะหน้าพัสดุ</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            title="ปิดหน้าต่าง"
            className="h-9 px-2.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface flex items-center justify-center gap-1 text-[12px] font-semibold cursor-pointer shrink-0 transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
            <span>ปิด</span>
          </button>
        </div>

        <div className="my-4 p-4 rounded-xl border-2 border-dashed border-outline-variant bg-white text-on-surface flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-surface-container pb-2">
            <div>
              <p className="text-[11px] text-on-surface-variant">ผู้ส่ง</p>
              <p className="text-[13px] font-bold">ร้านจง Dénew Bag Store</p>
            </div>
            <div className="flex flex-col items-end gap-1">
              {(order.orderType || order.channel) && (
                <span className="px-2 py-0.5 rounded bg-primary-fixed text-on-primary-fixed text-[11px] font-semibold">
                  {order.orderType === "walk_in"
                    ? "Walk-in"
                    : order.orderType === "delivery"
                      ? "ส่งของ"
                      : order.channel}
                </span>
              )}
              {(order.shippingOption || order.carrierName || order.courier) && (
                <span className="text-[10px] font-medium text-secondary">
                  {order.shippingOption === "store_delivery"
                    ? "ส่งถึงหน้าร้าน"
                    : order.shippingOption === "store_pickup"
                      ? "มารับหน้าร้าน"
                      : order.carrierName || order.courier || "ส่งขนส่ง"}
                </span>
              )}
            </div>
          </div>

          <div>
            <p className="text-[11px] text-on-surface-variant">ผู้รับ</p>
            <p className="text-[15px] font-bold">{order.customerName}</p>
            <p className="text-[12px] text-on-surface-variant mt-0.5">
              เลขออเดอร์ #{order.id} · ยอดรวม ฿
              {order.totalThb.toLocaleString()}
            </p>
          </div>

          <div className="bg-surface-container-low rounded-lg p-2.5 text-[12px] flex flex-col gap-1.5">
            <p className="font-semibold text-on-surface-variant text-[11px]">
              รายการสินค้าในกล่อง ({order.items.length} รายการ)
            </p>
            {order.items.map((item, idx) => {
              const resolvedImg = resolveOrderItemImage(item, products);
              return (
                <div
                  key={`${item.sku}-${item.colorName || idx}`}
                  className="flex items-center justify-between gap-2 bg-white/90 p-1.5 rounded-md border border-outline-variant/25"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ResilientImage
                      src={resolvedImg.src}
                      fallbackSrc={resolvedImg.fallbackSrc}
                      fallbackUrls={resolvedImg.fallbackUrls}
                      alt={item.name}
                      className="w-12 h-12 rounded-lg object-cover shrink-0 bg-surface-container border border-outline-variant/30"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-on-surface">
                        {item.name}
                      </p>
                      <p className="text-[10.5px] text-on-surface-variant truncate">
                        {item.sku}
                        {item.colorName ? ` · สี${item.colorName}` : ""}
                      </p>
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums shrink-0">
                    x{item.quantity}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pt-1 text-center">
            <div className="h-10 bg-[repeating-linear-gradient(90deg,#1e293b,#1e293b_2px,transparent_2px,transparent_5px,#1e293b_5px,#1e293b_8px,transparent_8px,transparent_10px)] rounded-sm opacity-85" />
            <p className="text-[11px] font-mono tracking-widest mt-1 text-on-surface-variant">
              {order.trackingCode || `TH-${order.id}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onPrinted(order.id);
              onClose();
            }}
            className="w-full h-11 rounded-xl bg-primary text-on-primary font-semibold text-[14px] flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">print</span>
            <span>สั่งพิมพ์ใบปะหน้า</span>
          </button>
        </div>
      </div>
    </div>
  );
}

