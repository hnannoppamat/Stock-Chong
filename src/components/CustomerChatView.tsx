import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ProductItem,
  RoleMode,
  ShopChatMessage,
  ShopChatSettings,
  ShopChatThread,
} from "../types";
import {
  deleteShopChatThread,
  markShopChatReadByStaff,
  saveShopChatSettings,
  sendStaffChatReply,
  subscribeShopChatMessages,
  subscribeShopChatSettings,
} from "../services/firestoreService";
import { createDefaultShopChatSettings } from "../utils/chatSettings";
import { getThumbnailImageUrl, uploadPhoto } from "../utils/image";
import { isSafePublicImageUrl } from "../utils/orderShare";
import { ChatSettingsModal } from "./modals/ChatSettingsModal";
import {
  ChatImageLightbox,
  ChatMessageAttachments,
  ChatPickerProduct,
  ChatProductPickerModal,
} from "./shop/ChatProductPickerModal";

interface CustomerChatViewProps {
  role: RoleMode;
  ownerName: string;
  cloudUid?: string | null;
  shopToken: string;
  threads: ShopChatThread[];
  products: ProductItem[];
  webPushSubscribed?: boolean;
  webPushBusy?: boolean;
  onToggleWebPush?: () => void;
  onOpenShareShopLink?: () => void;
  onNotify?: (message: string, icon?: string) => void;
}

const STAFF_CHAT_NAME_KEY = "denewstock_staff_chat_name_v1";

export function CustomerChatView({
  role,
  ownerName,
  cloudUid,
  shopToken,
  threads,
  products,
  webPushSubscribed = false,
  webPushBusy = false,
  onToggleWebPush,
  onOpenShareShopLink,
  onNotify,
}: CustomerChatViewProps) {
  const [selectedToken, setSelectedToken] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [messages, setMessages] = useState<ShopChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmDeleteToken, setConfirmDeleteToken] = useState<string | null>(
    null
  );
  const [staffDisplayName, setStaffDisplayName] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(STAFF_CHAT_NAME_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // ignore
    }
    return role === "owner" ? ownerName || "เจ้าของร้าน" : "พนักงานร้าน";
  });

  // Chat Settings state (live from Firestore)
  const [savedSettings, setSavedSettings] = useState<ShopChatSettings | null>(
    null
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Rich attachments (product picker + photo upload + lightbox)
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [attachedProduct, setAttachedProduct] =
    useState<ChatPickerProduct | null>(null);
  const [attachedImageUrl, setAttachedImageUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef(0);

  useEffect(() => {
    try {
      if (staffDisplayName.trim()) {
        window.localStorage.setItem(STAFF_CHAT_NAME_KEY, staffDisplayName.trim());
      }
    } catch {
      // ignore
    }
  }, [staffDisplayName]);

  // Subscribe to storefront chat settings
  useEffect(() => {
    if (!shopToken || !cloudUid) {
      setSavedSettings(null);
      return;
    }
    const unsubscribe = subscribeShopChatSettings(shopToken, (cfg) => {
      setSavedSettings(cfg);
    });
    return () => unsubscribe();
  }, [shopToken, cloudUid]);

  const effectiveSettings = useMemo(() => {
    if (savedSettings) return savedSettings;
    return createDefaultShopChatSettings(shopToken || "", cloudUid || "");
  }, [savedSettings, shopToken, cloudUid]);

  const pickerProducts = useMemo<ChatPickerProduct[]>(() => {
    return products.map((p) => {
      const totalStock =
        Array.isArray(p.colors) && p.colors.length > 0
          ? p.colors.reduce((sum, c) => sum + Math.max(0, c.stock || 0), 0)
          : Math.max(0, p.stock || 0);
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category || "ทั่วไป",
        extraCategories: p.extraCategories,
        sellPriceThb: p.sellPriceThb || 0,
        stock: totalStock,
        imageUrl: p.imageUrl,
        colorNames: (p.colors || []).map((c) => c.name),
      };
    });
  }, [products]);

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (th) =>
        th.customerName.toLowerCase().includes(q) ||
        (th.customerPhone || "").toLowerCase().includes(q) ||
        th.lastMessage.toLowerCase().includes(q)
    );
  }, [threads, searchQuery]);

  const activeThread = useMemo(
    () => threads.find((t) => t.chatToken === selectedToken) || null,
    [threads, selectedToken]
  );

  // Subscribe to messages for the active thread in real time
  useEffect(() => {
    if (!shopToken || !selectedToken) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }
    setLoadingMessages(true);
    prevMsgCountRef.current = 0;
    const unsubscribe = subscribeShopChatMessages(
      shopToken,
      selectedToken,
      (list) => {
        setMessages(list);
        setLoadingMessages(false);
      },
      () => {
        setLoadingMessages(false);
      }
    );
    return () => unsubscribe();
  }, [shopToken, selectedToken]);

  // Automatically clear unread counter for staff when thread is open
  useEffect(() => {
    if (!shopToken || !activeThread) return;
    if (activeThread.unreadByStaff > 0) {
      void markShopChatReadByStaff(shopToken, activeThread.chatToken);
    }
  }, [shopToken, activeThread]);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
    prevMsgCountRef.current = messages.length;
  }, [messages.length]);

  const totalUnread = useMemo(
    () => threads.reduce((sum, th) => sum + (th.unreadByStaff || 0), 0),
    [threads]
  );

  const handleSendReply = async (
    e?: FormEvent,
    override?: {
      text?: string;
      product?: ChatPickerProduct | null;
      imageUrl?: string | null;
    }
  ) => {
    if (e) e.preventDefault();
    if (!cloudUid || !shopToken || !activeThread || sending) return;

    const textToSend = (override?.text ?? replyText).trim();
    const productToSend =
      override?.product !== undefined ? override.product : attachedProduct;
    const imgToSend =
      override?.imageUrl !== undefined ? override.imageUrl : attachedImageUrl;

    if (!textToSend && !productToSend && !imgToSend) return;

    setSending(true);
    try {
      const ok = await sendStaffChatReply({
        uid: cloudUid,
        shopToken,
        chatToken: activeThread.chatToken,
        staffName:
          staffDisplayName.trim() ||
          (role === "owner" ? ownerName || "เจ้าของร้าน" : "พนักงานร้าน"),
        text: textToSend,
        productId: productToSend?.id,
        productSku: productToSend?.sku,
        productName: productToSend?.name,
        productPriceThb: productToSend?.sellPriceThb,
        productImageUrl:
          productToSend?.imageUrl && isSafePublicImageUrl(productToSend.imageUrl)
            ? productToSend.imageUrl
            : undefined,
        productStock: productToSend?.stock,
        imageUrl: imgToSend || undefined,
        currentUnreadByCustomer: activeThread.unreadByCustomer,
      });
      if (ok) {
        if (override?.text === undefined) setReplyText("");
        if (override?.product === undefined) setAttachedProduct(null);
        if (override?.imageUrl === undefined) setAttachedImageUrl(null);
      } else {
        onNotify?.("ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", "error");
      }
    } finally {
      setSending(false);
    }
  };

  const handleStaffPhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const res = await uploadPhoto(file, { folder: "general" });
      setAttachedImageUrl(res.url);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : "อัปโหลดรูปภาพไม่สำเร็จ",
        "error"
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveSettings = async (next: ShopChatSettings) => {
    if (!cloudUid || !shopToken) return;
    setSavingSettings(true);
    try {
      const ok = await saveShopChatSettings({
        ...next,
        shopToken,
        ownerUid: cloudUid,
      });
      if (ok) {
        setSettingsOpen(false);
        onNotify?.("บันทึกการตั้งค่าตอบแชทเรียบร้อยแล้ว", "check_circle");
      } else {
        onNotify?.("บันทึกการตั้งค่าแชทไม่สำเร็จ กรุณาลองใหม่", "error");
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteThread = async (chatToken: string) => {
    if (!shopToken) return;
    const ok = await deleteShopChatThread(shopToken, chatToken);
    setConfirmDeleteToken(null);
    if (ok) {
      if (selectedToken === chatToken) setSelectedToken(null);
      onNotify?.("ลบห้องแชทลูกค้าแล้ว", "delete");
    } else {
      onNotify?.("ไม่สามารถลบห้องแชทได้", "error");
    }
  };

  if (!cloudUid || !shopToken) {
    return (
      <section className="rounded-2xl border border-outline-variant/50 bg-white p-8 text-center flex flex-col items-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center">
          <span className="material-symbols-outlined text-[26px]">chat</span>
        </div>
        <h2 className="text-[16px] font-bold text-on-surface">
          แชทลูกค้าออนไลน์
        </h2>
        <p className="text-[13px] text-on-surface-variant max-w-md">
          กรุณาเชื่อมต่อระบบคลาวด์และเปิดใช้งานลิงก์สั่งซื้อลูกค้าก่อน เพื่อรับและตอบแชทลูกค้าจากหน้าลิงก์สั่งซื้อแบบเรียลไทม์
        </p>
        {onOpenShareShopLink && (
          <button
            type="button"
            onClick={onOpenShareShopLink}
            className="h-10 px-4 rounded-xl bg-primary text-on-primary text-[13px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              storefront
            </span>
            <span>เปิดตั้งค่าลิงก์สั่งซื้อลูกค้า</span>
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[22px]">chat</span>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-[17px] font-bold text-on-surface leading-tight">
                แชทลูกค้า (หน้าลิงก์สั่งซื้อ)
              </h1>
              {totalUnread > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-error text-on-error text-[11px] font-bold tabular-nums">
                  รอตอบ {totalUnread}
                </span>
              )}
            </div>
            <p className="text-[12px] text-on-surface-variant">
              ตอบแชทและส่งสินค้าจากคลังให้ลูกค้าได้ทันที ·{" "}
              <span
                className={
                  savedSettings?.autoReplyEnabled
                    ? "text-[#146e48] font-semibold"
                    : "text-on-surface-variant"
                }
              >
                ตอบอัตโนมัติ:{" "}
                {savedSettings
                  ? savedSettings.autoReplyEnabled
                    ? "เปิดอยู่"
                    : "ปิดอยู่"
                  : "ยังไม่บันทึก"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onToggleWebPush && (
            <button
              type="button"
              disabled={webPushBusy}
              onClick={onToggleWebPush}
              title={
                webPushSubscribed
                  ? "เปิดแจ้งเตือนเด้งหน้าจอมือถืออยู่ (กดเพื่อปิด)"
                  : "เปิดแจ้งเตือนเด้งหน้าจอมือถือแม้ปิดแอป"
              }
              className={`h-9 px-3 rounded-xl text-[12px] font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 ${
                webPushSubscribed
                  ? "bg-[#e6f5ee] hover:bg-[#d5eee2] border border-[#146e48]/30 text-[#146e48]"
                  : "bg-white hover:bg-surface-container-low border border-outline-variant/60 text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[17px]">
                {webPushSubscribed ? "notifications_active" : "notifications_off"}
              </span>
              <span>
                {webPushBusy
                  ? "กำลังตั้งค่า..."
                  : webPushSubscribed
                    ? "แจ้งเตือนมือถือ: เปิด"
                    : "เปิดแจ้งเตือนมือถือ"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="h-9 px-3 rounded-xl bg-white hover:bg-primary-fixed/40 border border-primary/40 text-primary text-[12px] font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[17px]">tune</span>
            <span>ตั้งค่าตอบแชท</span>
          </button>

          <label className="flex items-center gap-1.5 bg-white border border-outline-variant/55 rounded-xl px-2.5 h-9 text-[12px]">
            <span className="text-on-surface-variant whitespace-nowrap">
              ชื่อผู้ตอบ:
            </span>
            <input
              type="text"
              maxLength={60}
              value={staffDisplayName}
              onChange={(e) => setStaffDisplayName(e.target.value)}
              placeholder="ชื่อพนักงาน"
              className="w-24 sm:w-32 bg-transparent font-semibold text-on-surface focus:outline-none"
            />
          </label>
        </div>
      </div>

      {/* Main Split Inbox Layout */}
      <div className="rounded-2xl border border-outline-variant/55 bg-white shadow-2xs overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[540px] max-h-[76dvh]">
        {/* Left: Thread List */}
        <aside
          className={`md:col-span-4 border-b md:border-b-0 md:border-r border-outline-variant/45 flex flex-col min-h-0 ${
            activeThread ? "hidden md:flex" : "flex"
          }`}
        >
          <div className="p-3 border-b border-outline-variant/35">
            <div className="flex items-center gap-2 bg-surface-container-low rounded-xl px-3 h-10 border border-outline-variant/45">
              <span className="material-symbols-outlined text-[18px] text-on-surface-variant">
                search
              </span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อลูกค้า, เบอร์โทร..."
                className="flex-1 min-w-0 bg-transparent text-[13px] text-on-surface focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-outline-variant/25">
            {filteredThreads.length === 0 ? (
              <div className="p-8 text-center flex flex-col items-center gap-2 text-on-surface-variant">
                <span className="material-symbols-outlined text-[32px] opacity-60">
                  inbox
                </span>
                <p className="text-[13.5px] font-semibold text-on-surface">
                  {threads.length === 0
                    ? "ยังไม่มีข้อความแชทจากลูกค้า"
                    : "ไม่พบห้องแชทที่ค้นหา"}
                </p>
                <p className="text-[12px] max-w-xs">
                  {threads.length === 0
                    ? "เมื่อลูกค้ากดเมนู 'แชทกับร้านค้า' ในหน้าลิงก์สั่งซื้อและส่งข้อความ จะเด้งขึ้นมาที่นี่ทันที"
                    : "ลองเปลี่ยนคำค้นหาใหม่อีกครั้ง"}
                </p>
              </div>
            ) : (
              filteredThreads.map((th) => {
                const selected = th.chatToken === selectedToken;
                return (
                  <button
                    key={th.chatToken}
                    type="button"
                    onClick={() => {
                      setSelectedToken(th.chatToken);
                      setConfirmDeleteToken(null);
                      setAttachedProduct(null);
                      setAttachedImageUrl(null);
                    }}
                    className={`w-full text-left p-3.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                      selected
                        ? "bg-primary-fixed/40"
                        : "hover:bg-surface-container-low/70"
                    }`}
                  >
                    <div className="w-10 h-10 rounded-full bg-primary-fixed/80 text-on-primary-fixed font-bold text-[14px] flex items-center justify-center shrink-0">
                      {th.customerName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="text-[13.5px] font-bold text-on-surface truncate">
                          {th.customerName}
                        </p>
                        <span className="text-[10.5px] text-on-surface-variant shrink-0 tabular-nums">
                          {th.lastMessageAtLabel}
                        </span>
                      </div>
                      {th.customerPhone && (
                        <p className="text-[11px] text-on-surface-variant font-mono truncate">
                          {th.customerPhone}
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p
                          className={`text-[12px] truncate ${
                            th.unreadByStaff > 0
                              ? "font-bold text-on-surface"
                              : "text-on-surface-variant"
                          }`}
                        >
                          {th.lastSender === "staff" ? "คุณ: " : ""}
                          {th.lastMessage}
                        </p>
                        {th.unreadByStaff > 0 && (
                          <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-error text-on-error text-[10.5px] font-extrabold flex items-center justify-center shrink-0 tabular-nums">
                            {th.unreadByStaff > 99 ? "99+" : th.unreadByStaff}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right: Active Conversation Pane */}
        <div
          className={`md:col-span-8 flex flex-col min-h-0 bg-surface-container-low/30 ${
            activeThread ? "flex" : "hidden md:flex"
          }`}
        >
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-on-surface-variant gap-2">
              <div className="w-14 h-14 rounded-2xl bg-primary-fixed/60 text-on-primary-fixed flex items-center justify-center">
                <span className="material-symbols-outlined text-[30px]">
                  quickreply
                </span>
              </div>
              <p className="text-[15px] font-bold text-on-surface">
                เลือกรายชื่อลูกค้าทางด้านซ้ายเพื่อตอบแชท
              </p>
              <p className="text-[12.5px] max-w-sm">
                สามารถกดส่งสินค้าจากคลัง แนบรูปภาพ หรือตั้งค่าตอบกลับอัตโนมัติได้จากหน้านี้เลยค่ะ
              </p>
            </div>
          ) : (
            <>
              {/* Conversation Header */}
              <div className="px-3.5 py-3 bg-white border-b border-outline-variant/40 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedToken(null)}
                    aria-label="กลับรายการแชท"
                    className="md:hidden w-9 h-9 rounded-xl bg-surface-container-low text-on-surface flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[20px]">
                      arrow_back
                    </span>
                  </button>
                  <div className="w-9 h-9 rounded-full bg-primary-fixed text-on-primary-fixed font-bold text-[14px] flex items-center justify-center shrink-0">
                    {activeThread.customerName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold text-on-surface truncate leading-tight">
                      {activeThread.customerName}
                    </p>
                    <p className="text-[11.5px] text-on-surface-variant truncate">
                      {activeThread.customerPhone
                        ? `โทร ${activeThread.customerPhone}`
                        : "ลูกค้าจากหน้าลิงก์สั่งซื้อ"}
                    </p>
                  </div>
                </div>

                {role === "owner" && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {confirmDeleteToken === activeThread.chatToken ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeleteThread(activeThread.chatToken)
                          }
                          className="h-8 px-2.5 rounded-lg bg-error text-on-error text-[11.5px] font-bold cursor-pointer"
                        >
                          ยืนยันลบ
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteToken(null)}
                          className="h-8 px-2.5 rounded-lg bg-surface-container text-on-surface text-[11.5px] font-semibold cursor-pointer"
                        >
                          ยกเลิก
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteToken(activeThread.chatToken)
                        }
                        title="ลบห้องแชทนี้"
                        aria-label="ลบห้องแชทนี้"
                        className="w-9 h-9 rounded-xl hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          delete
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Message Feed */}
              <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 flex flex-col gap-3">
                {loadingMessages ? (
                  <div className="flex-1 flex items-center justify-center text-on-surface-variant gap-2">
                    <span className="material-symbols-outlined animate-spin text-primary">
                      progress_activity
                    </span>
                    <span className="text-[12.5px]">กำลังโหลดข้อความ...</span>
                  </div>
                ) : messages.length === 0 ? (
                  <p className="text-center text-[12.5px] text-on-surface-variant py-8">
                    ยังไม่มีข้อความในห้องนี้
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isStaff = msg.sender === "staff";
                    const isAuto = msg.sender === "auto";
                    const alignRight = isStaff || isAuto;
                    return (
                      <div
                        key={msg.messageId}
                        className={`flex flex-col ${
                          alignRight ? "items-end" : "items-start"
                        }`}
                      >
                        <span className="text-[10.5px] font-semibold text-on-surface-variant px-1 mb-0.5 flex items-center gap-1">
                          {isAuto && (
                            <span className="material-symbols-outlined text-[13px] text-primary">
                              bolt
                            </span>
                          )}
                          <span>
                            {isAuto
                              ? `${msg.senderName || "ระบบตอบอัตโนมัติ"} (อัตโนมัติ)`
                              : msg.senderName}
                          </span>
                        </span>
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed shadow-2xs ${
                            isStaff
                              ? "bg-primary text-on-primary rounded-br-md"
                              : isAuto
                                ? "bg-[#fff2f8] text-on-surface border border-primary/30 rounded-br-md"
                                : "bg-white text-on-surface border border-outline-variant/45 rounded-bl-md"
                          }`}
                        >
                          <ChatMessageAttachments
                            msg={msg}
                            isOwnBubble={isStaff}
                            onZoomImage={(url) => setLightboxUrl(url)}
                          />
                          <p className="whitespace-pre-wrap break-words">
                            {msg.text}
                          </p>
                          <p
                            className={`text-[10px] mt-1 text-right tabular-nums ${
                              isStaff
                                ? "text-on-primary/80"
                                : "text-on-surface-variant"
                            }`}
                          >
                            {msg.createdAtLabel}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={scrollEndRef} />
              </div>

              {/* Pending Attachment Previews (Product / Photo) */}
              {(attachedProduct || attachedImageUrl) && (
                <div className="px-3 py-2 bg-primary-fixed/35 border-t border-primary/25 flex flex-wrap items-center gap-2">
                  {attachedProduct && (
                    <div className="flex items-center gap-2 bg-white border border-primary/30 rounded-xl px-2.5 py-1.5 max-w-full">
                      {attachedProduct.imageUrl &&
                      isSafePublicImageUrl(attachedProduct.imageUrl) ? (
                        <img
                          src={getThumbnailImageUrl(attachedProduct.imageUrl)}
                          alt={attachedProduct.name}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-lg object-cover shrink-0"
                        />
                      ) : (
                        <span className="material-symbols-outlined text-[18px] text-primary shrink-0">
                          shopping_bag
                        </span>
                      )}
                      <div className="min-w-0 text-[11.5px]">
                        <p className="font-bold text-on-surface truncate max-w-[200px]">
                          [{attachedProduct.sku}] {attachedProduct.name}
                        </p>
                        <p className="text-primary font-extrabold tabular-nums">
                          ฿{attachedProduct.sellPriceThb.toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttachedProduct(null)}
                        aria-label="ลบสินค้าที่แนบ"
                        className="w-6 h-6 rounded-lg hover:bg-surface-container-low text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[15px]">
                          close
                        </span>
                      </button>
                    </div>
                  )}

                  {attachedImageUrl && (
                    <div className="relative inline-flex items-center bg-white border border-primary/30 rounded-xl p-1">
                      <img
                        src={getThumbnailImageUrl(attachedImageUrl)}
                        alt="รูปที่แนบ"
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-lg object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setAttachedImageUrl(null)}
                        aria-label="ลบรูปที่แนบ"
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-error text-on-error flex items-center justify-center cursor-pointer shadow-xs"
                      >
                        <span className="material-symbols-outlined text-[13px]">
                          close
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Quick Reply Buttons */}
              {effectiveSettings.quickReplies.length > 0 && (
                <div className="px-3 pt-2 pb-1 bg-white border-t border-outline-variant/35 flex items-center gap-1.5 overflow-x-auto">
                  {effectiveSettings.quickReplies.map((qr, idx) => (
                    <button
                      key={`${idx}-${qr.slice(0, 14)}`}
                      type="button"
                      onClick={() => setReplyText(qr)}
                      className="px-2.5 py-1 rounded-lg bg-surface-container-low hover:bg-primary-fixed/50 border border-outline-variant/45 text-[11px] font-medium text-on-surface whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {qr.length > 36 ? `${qr.slice(0, 36)}...` : qr}
                    </button>
                  ))}
                </div>
              )}

              {/* Hidden Photo Input for Staff */}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleStaffPhotoChange(e)}
              />

              {/* Reply Input + Send Product & Photo Actions */}
              <form
                onSubmit={(e) => void handleSendReply(e)}
                className="p-2.5 sm:p-3 bg-white flex items-center gap-1.5 sm:gap-2"
              >
                <button
                  type="button"
                  onClick={() => setProductPickerOpen(true)}
                  title="เลือกสินค้าจากคลังส่งให้ลูกค้า"
                  className="h-11 px-2.5 sm:px-3 rounded-xl bg-primary-fixed/65 hover:bg-primary-fixed text-on-primary-fixed text-[12px] font-bold flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    shopping_bag
                  </span>
                  <span className="hidden sm:inline">ส่งสินค้า</span>
                </button>

                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => photoInputRef.current?.click()}
                  title="ส่งรูปภาพให้ลูกค้า"
                  aria-label="ส่งรูปภาพให้ลูกค้า"
                  className="w-11 h-11 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-on-surface-variant hover:text-primary flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <span
                    className={`material-symbols-outlined text-[20px] ${
                      uploadingPhoto ? "animate-spin text-primary" : ""
                    }`}
                  >
                    {uploadingPhoto ? "progress_activity" : "add_photo_alternate"}
                  </span>
                </button>

                <input
                  type="text"
                  maxLength={1000}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={`ตอบกลับ ${activeThread.customerName}...`}
                  className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-surface-container-low border border-outline-variant/55 focus:border-primary focus:bg-white text-[13.5px] text-on-surface focus:outline-none"
                />

                <button
                  type="submit"
                  disabled={
                    sending ||
                    uploadingPhoto ||
                    (!replyText.trim() && !attachedProduct && !attachedImageUrl)
                  }
                  className="h-11 px-3.5 sm:px-4 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[13px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {sending ? "progress_activity" : "send"}
                  </span>
                  <span>ส่ง</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Modals */}
      <ChatSettingsModal
        open={settingsOpen}
        settings={effectiveSettings}
        saving={savingSettings}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
      />

      <ChatProductPickerModal
        open={productPickerOpen}
        products={pickerProducts}
        mode="staff"
        onClose={() => setProductPickerOpen(false)}
        onSelectProduct={(prod, sendNow) => {
          setProductPickerOpen(false);
          if (sendNow) {
            void handleSendReply(undefined, {
              text: replyText.trim(),
              product: prod,
              imageUrl: attachedImageUrl,
            });
          } else {
            setAttachedProduct(prod);
          }
        }}
      />

      <ChatImageLightbox
        imageUrl={lightboxUrl}
        onClose={() => setLightboxUrl(null)}
      />
    </section>
  );
}
