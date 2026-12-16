import {
  ChangeEvent,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  PublicShopProduct,
  ShopChatMessage,
  ShopChatSettings,
} from "../../types";
import {
  fetchShopChatMessagesViaRest,
  fetchShopChatSettingsViaRest,
  fetchShopChatThreadViaRest,
  markShopChatReadByCustomerViaRest,
  sendAutoChatReplyViaRest,
  sendCustomerChatMessageViaRest,
} from "../../utils/publicFirestoreRest";
import { resolveAutoReplyText } from "../../utils/chatSettings";
import { getThumbnailImageUrl, uploadPhoto } from "../../utils/image";
import { isSafePublicImageUrl } from "../../utils/orderShare";
import { triggerShopPushEvent } from "../../utils/webPush";
import { saveCustomerProfile } from "./customerShopStorage";
import {
  ChatImageLightbox,
  ChatMessageAttachments,
  ChatPickerProduct,
  ChatProductPickerModal,
} from "./ChatProductPickerModal";

interface ShopCustomerChatTabProps {
  shopToken: string;
  ownerUid: string;
  storeName: string;
  chatToken: string;
  lang: "th" | "zh";
  isPreview?: boolean;
  customerName: string;
  customerPhone: string;
  onUpdateCustomerProfile: (name: string, phone: string) => void;
  catalogProducts: PublicShopProduct[];
  attachedProduct: PublicShopProduct | null;
  onSelectAttachedProduct: (product: PublicShopProduct | null) => void;
  onClearAttachedProduct: () => void;
  onOpenProductFromChat?: (product: PublicShopProduct) => void;
  onUnreadCountChange?: (count: number) => void;
}

export function ShopCustomerChatTab({
  shopToken,
  ownerUid,
  storeName,
  chatToken,
  lang,
  isPreview = false,
  customerName,
  customerPhone,
  onUpdateCustomerProfile,
  catalogProducts,
  attachedProduct,
  onSelectAttachedProduct,
  onClearAttachedProduct,
  onOpenProductFromChat,
  onUnreadCountChange,
}: ShopCustomerChatTabProps) {
  const t = (th: string, zh: string) => (lang === "zh" ? zh : th);

  const [messages, setMessages] = useState<ShopChatMessage[]>([]);
  const [chatSettings, setChatSettings] = useState<ShopChatSettings | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftName, setDraftName] = useState(customerName);
  const [draftPhone, setDraftPhone] = useState(customerPhone);

  // Customer product picker + camera/gallery photo upload + lightbox
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [attachedPhotoUrl, setAttachedPhotoUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef(0);

  useEffect(() => {
    setDraftName(customerName);
    setDraftPhone(customerPhone);
  }, [customerName, customerPhone]);

  // Fetch store's chat settings once when entering chat tab
  useEffect(() => {
    if (!shopToken) return;
    let active = true;
    void fetchShopChatSettingsViaRest(shopToken).then((cfg) => {
      if (active) setChatSettings(cfg);
    });
    return () => {
      active = false;
    };
  }, [shopToken]);

  const pickerProducts = useMemo<ChatPickerProduct[]>(() => {
    return catalogProducts.map((p) => {
      const totalStock =
        Array.isArray(p.colors) && p.colors.length > 0
          ? p.colors.reduce((sum, c) => sum + Math.max(0, c.stock || 0), 0)
          : Math.max(0, p.stock || 0);
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category || t("ทั่วไป", "通用"),
        extraCategories: p.extraCategories,
        sellPriceThb: p.sellPriceThb || 0,
        stock: totalStock,
        imageUrl: p.imageUrl || p.thumbUrl,
        colorNames: (p.colors || []).map((c) => c.name),
      };
    });
  }, [catalogProducts, lang]);

  const loadChat = useCallback(
    async (silent = false) => {
      if (!shopToken || !chatToken) return;
      if (!silent) setRefreshing(true);
      try {
        const [thread, msgs] = await Promise.all([
          fetchShopChatThreadViaRest(shopToken, chatToken),
          fetchShopChatMessagesViaRest(shopToken, chatToken),
        ]);
        setMessages(msgs);
        if (thread && thread.unreadByCustomer > 0 && !isPreview) {
          void markShopChatReadByCustomerViaRest(shopToken, chatToken);
        }
        onUnreadCountChange?.(0);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [shopToken, chatToken, isPreview, onUnreadCountChange]
  );

  useEffect(() => {
    void loadChat(false);
    const interval = window.setInterval(() => {
      void loadChat(true);
    }, 6000);
    return () => window.clearInterval(interval);
  }, [loadChat]);

  useEffect(() => {
    if (messages.length > prevCountRef.current) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  const handleSaveProfile = () => {
    const cleanName = draftName.trim();
    const cleanPhone = draftPhone.trim();
    onUpdateCustomerProfile(cleanName, cleanPhone);
    saveCustomerProfile(shopToken, { name: cleanName, phone: cleanPhone });
    setEditingProfile(false);
  };

  const handlePhotoFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (isPreview) {
      setErrorMsg(
        t(
          "โหมดตัวอย่างสำหรับร้านค้า — ส่งลิงก์ให้ลูกค้าเปิดเพื่ออัปโหลดรูปจริง",
          "商家预览模式 — 请发送链接给顾客体验真实传图"
        )
      );
      return;
    }

    setErrorMsg(null);
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadPhoto(file, { folder: "general" });
      setAttachedPhotoUrl(uploaded.url);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t("อัปโหลดรูปไม่สำเร็จ กรุณาลองใหม่", "图片上传失败，请重试")
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSend = async (
    e?: FormEvent,
    override?: {
      text?: string;
      product?: PublicShopProduct | null;
      photoUrl?: string | null;
    }
  ) => {
    if (e) e.preventDefault();
    const textToSend = (override?.text ?? inputText).trim();
    const productToSend =
      override?.product !== undefined ? override.product : attachedProduct;
    const photoToSend =
      override?.photoUrl !== undefined ? override.photoUrl : attachedPhotoUrl;

    if ((!textToSend && !productToSend && !photoToSend) || sending) return;

    if (isPreview) {
      setErrorMsg(
        t(
          "โหมดตัวอย่างสำหรับร้านค้า — ส่งลิงก์ให้ลูกค้าเปิดเพื่อแชทจริง",
          "商家预览模式 — 请发送链接给顾客体验真实聊天"
        )
      );
      return;
    }

    const effectiveName =
      (draftName || customerName).trim() || t("ลูกค้าหน้าร้าน", "线上顾客");
    const effectivePhone = (draftPhone || customerPhone).trim();

    if (effectiveName !== customerName || effectivePhone !== customerPhone) {
      onUpdateCustomerProfile(effectiveName, effectivePhone);
      saveCustomerProfile(shopToken, {
        name: effectiveName,
        phone: effectivePhone,
      });
    }

    const prodStock = productToSend
      ? Array.isArray(productToSend.colors) && productToSend.colors.length > 0
        ? productToSend.colors.reduce(
            (sum, c) => sum + Math.max(0, c.stock || 0),
            0
          )
        : Math.max(0, productToSend.stock || 0)
      : undefined;

    const prodImgRaw = productToSend?.imageUrl || productToSend?.thumbUrl;
    const prodImg = isSafePublicImageUrl(prodImgRaw) ? prodImgRaw : undefined;

    const prevSnapshot = messages;
    setErrorMsg(null);
    setSending(true);
    try {
      const result = await sendCustomerChatMessageViaRest({
        shopToken,
        chatToken,
        ownerUid,
        customerName: effectiveName,
        customerPhone: effectivePhone || undefined,
        text: textToSend,
        productId: productToSend?.id,
        productSku: productToSend?.sku,
        productName: productToSend?.name,
        productPriceThb: productToSend?.sellPriceThb,
        productImageUrl: prodImg,
        productStock: prodStock,
        imageUrl: photoToSend || undefined,
      });

      if (!result.ok || !result.message) {
        setErrorMsg(
          t("ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", "发送失败，请重试")
        );
        return;
      }

      const sentMsg = result.message;
      setMessages((prev) => [...prev, sentMsg]);
      if (override?.text === undefined) setInputText("");
      if (override?.product === undefined && attachedProduct) {
        onClearAttachedProduct();
      }
      if (override?.photoUrl === undefined && attachedPhotoUrl) {
        setAttachedPhotoUrl(null);
      }

      // Trigger background Web Push notification for store staff/owner devices
      const pushPreview =
        sentMsg.text ||
        (sentMsg.productName
          ? `สอบถามสินค้า: ${sentMsg.productName}`
          : sentMsg.imageUrl
            ? "ส่งรูปภาพแนบมาสอบถาม"
            : "ส่งข้อความใหม่");
      triggerShopPushEvent({
        shopToken,
        type: "customer_chat",
        customerName: effectiveName,
        preview: pushPreview,
      });

      // Check and fire store auto-reply if configured & enabled
      const autoReplyText = resolveAutoReplyText({
        settings: chatSettings,
        customerText: sentMsg.text,
        previousMessages: prevSnapshot,
      });
      if (autoReplyText) {
        const autoRes = await sendAutoChatReplyViaRest({
          shopToken,
          chatToken,
          ownerUid,
          senderName: t("ตอบอัตโนมัติ", "自动回复"),
          text: autoReplyText,
        });
        if (autoRes.ok && autoRes.message) {
          setMessages((prev) => [...prev, autoRes.message!]);
        }
      }
    } finally {
      setSending(false);
    }
  };

  const handleOpenProductFromBubble = (msg: ShopChatMessage) => {
    if (!onOpenProductFromChat) return;
    const match =
      (msg.productId &&
        catalogProducts.find((p) => p.id === msg.productId)) ||
      (msg.productSku &&
        catalogProducts.find((p) => p.sku === msg.productSku)) ||
      null;
    if (match) {
      onOpenProductFromChat(match);
    }
  };

  const quickQuestions =
    lang === "zh"
      ? [
          "请问这款还有现货吗？",
          "运费怎么计算？",
          "我想查询订单进度",
          "可以帮我推荐热卖款吗？",
        ]
      : [
          "สอบถามสต็อกสินค้าพร้อมส่งค่ะ",
          "สอบถามค่าจัดส่งและรอบส่งค่ะ",
          "ช่วยเช็กสถานะออเดอร์ให้หน่อยค่ะ",
          "มีรุ่นขายดีแนะนำไหมคะ",
        ];

  return (
    <section
      aria-label={t("แชทกับร้านค้า", "联系商家客服")}
      className="flex flex-col gap-3 max-w-3xl mx-auto w-full"
    >
      {/* Chat Header Card */}
      <div className="rounded-2xl border border-outline-variant/45 bg-white p-3.5 shadow-2xs flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[22px]">chat</span>
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-on-surface truncate leading-tight">
              {t("แชทสอบถามพนักงาน", "联系店员咨询")}
            </h2>
            <p className="text-[11.5px] text-on-surface-variant truncate">
              {storeName} ·{" "}
              {t("เลือกสินค้าในคลังหรือถ่ายรูปส่งมาถามได้เลย", "可选商品或拍照发给店员")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setEditingProfile((prev) => !prev)}
            className="h-9 px-2.5 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[11.5px] font-semibold text-on-surface flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[16px] text-primary">
              person
            </span>
            <span className="max-w-[90px] truncate">
              {customerName.trim() || t("ตั้งชื่อคุณ", "填写姓名")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void loadChat(false)}
            disabled={refreshing}
            aria-label={t("รีเฟรชแชท", "刷新聊天")}
            className="w-9 h-9 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-on-surface-variant flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <span
              className={`material-symbols-outlined text-[18px] ${
                refreshing ? "animate-spin" : ""
              }`}
            >
              refresh
            </span>
          </button>
        </div>
      </div>

      {/* Collapsible Customer Profile Bar */}
      {(editingProfile || (!customerName.trim() && messages.length === 0)) && (
        <div className="rounded-2xl border border-primary/30 bg-[#fff7fb] p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12.5px] font-bold text-on-surface">
              {t(
                "ระบุชื่อลูกค้าเพื่อให้พนักงานตอบกลับได้ถูกต้อง",
                "填写姓名方便店员回复"
              )}
            </p>
            {editingProfile && (
              <button
                type="button"
                onClick={() => setEditingProfile(false)}
                className="text-[11.5px] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                {t("ปิด", "收起")}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              maxLength={120}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder={t("ชื่อเล่น / ชื่อร้านของคุณ", "您的称呼 / 店名")}
              className="h-10 px-3 rounded-xl bg-white border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:border-primary"
            />
            <input
              type="tel"
              maxLength={40}
              value={draftPhone}
              onChange={(e) => setDraftPhone(e.target.value)}
              placeholder={t("เบอร์โทร (ไม่บังคับ)", "联系电话（选填）")}
              className="h-10 px-3 rounded-xl bg-white border border-outline-variant/55 text-[13px] text-on-surface focus:outline-none focus:border-primary"
            />
          </div>
          {editingProfile && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleSaveProfile}
                className="h-9 px-4 rounded-xl bg-primary text-on-primary text-[12px] font-bold cursor-pointer"
              >
                {t("บันทึกชื่อ", "保存信息")}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Messages Conversation Container */}
      <div className="rounded-2xl border border-outline-variant/45 bg-surface-container-low/40 flex flex-col overflow-hidden min-h-[400px] max-h-[62dvh]">
        {/* Store Welcome Greeting (from Chat Settings) */}
        {chatSettings?.welcomeMessage?.trim() && (
          <div className="px-3.5 py-2.5 bg-[#fff5fa] border-b border-primary/20 flex items-start gap-2 text-[12px] text-on-surface">
            <span className="material-symbols-outlined text-[17px] text-primary shrink-0 mt-0.5">
              storefront
            </span>
            <p className="leading-snug whitespace-pre-wrap">
              {chatSettings.welcomeMessage}
            </p>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 flex flex-col gap-3">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-on-surface-variant gap-2">
              <span className="material-symbols-outlined text-[28px] animate-spin text-primary">
                progress_activity
              </span>
              <p className="text-[12.5px]">
                {t("กำลังโหลดประวัติแชท...", "正在加载聊天记录...")}
              </p>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-5 px-2 gap-3">
              <div className="w-12 h-12 rounded-2xl bg-primary-fixed/70 text-on-primary-fixed flex items-center justify-center">
                <span className="material-symbols-outlined text-[26px]">
                  quickreply
                </span>
              </div>
              <div>
                <p className="text-[14px] font-bold text-on-surface">
                  {t("เริ่มต้นคุยกับพนักงานร้านได้เลย", "欢迎向店员咨询")}
                </p>
                <p className="text-[12px] text-on-surface-variant mt-0.5 max-w-sm">
                  {t(
                    "เลือกสินค้าจากคลัง ถ่ายรูปสินค้าที่สนใจ หรือพิมพ์ข้อความสอบถามได้ทันที",
                    "可从库存挑选商品、拍照发送或直接输入问题咨询"
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-1.5 mt-1">
                {quickQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSend(undefined, { text: q })}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-primary-fixed/40 border border-outline-variant/55 text-[12px] font-medium text-on-surface cursor-pointer transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isCustomer = msg.sender === "customer";
              const isAuto = msg.sender === "auto";
              const hasCatalogMatch = Boolean(
                onOpenProductFromChat &&
                  ((msg.productId &&
                    catalogProducts.some((p) => p.id === msg.productId)) ||
                    (msg.productSku &&
                      catalogProducts.some((p) => p.sku === msg.productSku)))
              );
              return (
                <div
                  key={msg.messageId}
                  className={`flex flex-col ${
                    isCustomer ? "items-end" : "items-start"
                  }`}
                >
                  <span className="text-[10.5px] font-semibold text-on-surface-variant px-1 mb-0.5 flex items-center gap-1">
                    {isAuto && (
                      <span className="material-symbols-outlined text-[13px] text-primary">
                        bolt
                      </span>
                    )}
                    <span>
                      {isCustomer
                        ? msg.senderName || t("คุณ", "我")
                        : isAuto
                          ? `${t("ตอบอัตโนมัติ", "自动回复")} · ${storeName}`
                          : `${msg.senderName || t("พนักงานร้าน", "店员")} · ${storeName}`}
                    </span>
                  </span>
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed shadow-2xs ${
                      isCustomer
                        ? "bg-primary text-on-primary rounded-br-md"
                        : isAuto
                          ? "bg-[#fff4f9] text-on-surface border border-primary/25 rounded-bl-md"
                          : "bg-white text-on-surface border border-outline-variant/45 rounded-bl-md"
                    }`}
                  >
                    <ChatMessageAttachments
                      msg={msg}
                      isOwnBubble={isCustomer}
                      lang={lang}
                      onZoomImage={(url) => setLightboxUrl(url)}
                      onOpenProduct={
                        hasCatalogMatch
                          ? () => handleOpenProductFromBubble(msg)
                          : undefined
                      }
                    />
                    <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                    <p
                      className={`text-[10px] mt-1 text-right tabular-nums ${
                        isCustomer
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

        {/* Attached Product / Photo Preview Banner */}
        {(attachedProduct || attachedPhotoUrl) && (
          <div className="px-3 py-2 bg-primary-fixed/35 border-t border-primary/20 flex flex-wrap items-center gap-2">
            {attachedProduct && (
              <div className="flex items-center gap-2 bg-white border border-primary/30 rounded-xl px-2.5 py-1.5 max-w-full">
                {(attachedProduct.thumbUrl || attachedProduct.imageUrl) &&
                isSafePublicImageUrl(
                  attachedProduct.thumbUrl || attachedProduct.imageUrl
                ) ? (
                  <img
                    src={getThumbnailImageUrl(
                      attachedProduct.thumbUrl || attachedProduct.imageUrl
                    )}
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
                  <p className="font-bold text-on-surface truncate max-w-[190px]">
                    [{attachedProduct.sku}] {attachedProduct.name}
                  </p>
                  <p className="text-primary font-extrabold tabular-nums">
                    ฿{attachedProduct.sellPriceThb.toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClearAttachedProduct}
                  aria-label={t("ยกเลิกแนบสินค้า", "取消关联商品")}
                  className="w-6 h-6 rounded-lg hover:bg-surface-container-low text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    close
                  </span>
                </button>
              </div>
            )}

            {attachedPhotoUrl && (
              <div className="relative inline-flex items-center bg-white border border-primary/30 rounded-xl p-1">
                <img
                  src={getThumbnailImageUrl(attachedPhotoUrl)}
                  alt={t("รูปที่จะส่งถามร้าน", "待发送图片")}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-lg object-cover"
                />
                <button
                  type="button"
                  onClick={() => setAttachedPhotoUrl(null)}
                  aria-label={t("ลบรูปที่แนบ", "移除图片")}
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

        {errorMsg && (
          <div className="px-3.5 py-2 bg-error-container text-on-error-container text-[12px] font-medium">
            {errorMsg}
          </div>
        )}

        {/* Customer Action Strip: Pick Product from Catalog / Take Photo / Choose Gallery Photo */}
        <div className="px-2.5 pt-2 pb-1.5 bg-white border-t border-outline-variant/40 flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setProductPickerOpen(true)}
            className="h-9 px-3 rounded-xl bg-primary-fixed/65 hover:bg-primary-fixed text-on-primary-fixed text-[12px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[17px]">
              shopping_bag
            </span>
            <span>{t("เลือกสินค้าถามร้าน", "选商品提问")}</span>
          </button>

          <button
            type="button"
            disabled={uploadingPhoto}
            onClick={() => cameraInputRef.current?.click()}
            className="h-9 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-on-surface text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <span
              className={`material-symbols-outlined text-[17px] text-primary ${
                uploadingPhoto ? "animate-spin" : ""
              }`}
            >
              {uploadingPhoto ? "progress_activity" : "photo_camera"}
            </span>
            <span>
              {uploadingPhoto
                ? t("กำลังอัปโหลด...", "上传中...")
                : t("ถ่ายรูปถาม", "拍照提问")}
            </span>
          </button>

          <button
            type="button"
            disabled={uploadingPhoto}
            onClick={() => galleryInputRef.current?.click()}
            className="h-9 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-on-surface text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[17px] text-primary">
              photo_library
            </span>
            <span>{t("เลือกรูป", "相册选图")}</span>
          </button>
        </div>

        {/* Hidden Camera & Gallery File Inputs */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => void handlePhotoFileSelected(e)}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handlePhotoFileSelected(e)}
        />

        {/* Message Input Bar */}
        <form
          onSubmit={(e) => void handleSend(e)}
          className="px-2.5 pb-2.5 pt-1 sm:px-3 sm:pb-3 bg-white flex items-center gap-2"
        >
          <input
            type="text"
            maxLength={1000}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={t(
              "พิมพ์ข้อความสอบถามพนักงานร้าน...",
              "输入您想咨询店员的问题..."
            )}
            className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-surface-container-low border border-outline-variant/55 focus:border-primary focus:bg-white text-[13.5px] text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none"
          />
          <button
            type="submit"
            disabled={
              sending ||
              uploadingPhoto ||
              (!inputText.trim() && !attachedProduct && !attachedPhotoUrl)
            }
            className="h-11 px-4 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[13px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">
              {sending ? "progress_activity" : "send"}
            </span>
            <span className="hidden sm:inline">{t("ส่ง", "发送")}</span>
          </button>
        </form>
      </div>

      {/* Product Picker Modal (All Catalog Products) */}
      <ChatProductPickerModal
        open={productPickerOpen}
        products={pickerProducts}
        mode="customer"
        lang={lang}
        onClose={() => setProductPickerOpen(false)}
        onSelectProduct={(picked, sendNow) => {
          setProductPickerOpen(false);
          const matched =
            catalogProducts.find((p) => p.id === picked.id) ||
            catalogProducts.find((p) => p.sku === picked.sku) ||
            null;
          if (!matched) return;
          if (sendNow) {
            void handleSend(undefined, {
              text: inputText.trim(),
              product: matched,
              photoUrl: attachedPhotoUrl,
            });
          } else {
            onSelectAttachedProduct(matched);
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
