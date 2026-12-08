import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { PublicShopProduct, ShopChatMessage } from "../../types";
import {
  fetchShopChatMessagesViaRest,
  fetchShopChatThreadViaRest,
  markShopChatReadByCustomerViaRest,
  sendCustomerChatMessageViaRest,
} from "../../utils/publicFirestoreRest";
import { saveCustomerProfile } from "./customerShopStorage";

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
  attachedProduct: PublicShopProduct | null;
  onClearAttachedProduct: () => void;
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
  attachedProduct,
  onClearAttachedProduct,
  onUnreadCountChange,
}: ShopCustomerChatTabProps) {
  const t = (th: string, zh: string) => (lang === "zh" ? zh : th);

  const [messages, setMessages] = useState<ShopChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftName, setDraftName] = useState(customerName);
  const [draftPhone, setDraftPhone] = useState(customerPhone);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef(0);

  useEffect(() => {
    setDraftName(customerName);
    setDraftPhone(customerPhone);
  }, [customerName, customerPhone]);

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

  const handleSend = async (e?: FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const textToSend = (overrideText ?? inputText).trim();
    if (!textToSend || sending) return;

    if (isPreview) {
      setErrorMsg(
        t(
          "โหมดตัวอย่างสำหรับร้านค้า — ส่งลิงก์ให้ลูกค้าเปิดเพื่อแชทจริง",
          "商家预览模式 — 请发送链接给顾客体验真实聊天"
        )
      );
      return;
    }

    const effectiveName = (draftName || customerName).trim() || t("ลูกค้าหน้าร้าน", "线上顾客");
    const effectivePhone = (draftPhone || customerPhone).trim();

    if (effectiveName !== customerName || effectivePhone !== customerPhone) {
      onUpdateCustomerProfile(effectiveName, effectivePhone);
      saveCustomerProfile(shopToken, { name: effectiveName, phone: effectivePhone });
    }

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
        productSku: attachedProduct?.sku,
        productName: attachedProduct?.name,
      });

      if (!result.ok || !result.message) {
        setErrorMsg(
          t(
            "ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
            "发送失败，请重试"
          )
        );
        return;
      }

      setMessages((prev) => [...prev, result.message!]);
      setInputText("");
      if (attachedProduct) onClearAttachedProduct();
    } finally {
      setSending(false);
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
              {t("ข้อความจะส่งตรงถึงพนักงานหลังบ้านทันที", "消息将直达店铺客服")}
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
              {t("ระบุชื่อลูกค้าเพื่อให้พนักงานตอบกลับได้ถูกต้อง", "填写姓名方便店员回复")}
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
      <div className="rounded-2xl border border-outline-variant/45 bg-surface-container-low/40 flex flex-col overflow-hidden min-h-[380px] max-h-[58dvh]">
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
            <div className="flex-1 flex flex-col items-center justify-center text-center py-6 px-2 gap-3">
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
                    "สอบถามสต็อก สี ขนาด ค่าส่ง หรือสถานะออเดอร์ พนักงานร้านจะเห็นข้อความทันที",
                    "可咨询库存、颜色、尺寸、运费或订单状态，店员将尽快回复"
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-1.5 mt-1">
                {quickQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSend(undefined, q)}
                    className="px-3 py-1.5 rounded-full bg-white hover:bg-primary-fixed/40 border border-outline-variant/55 text-[12px] font-medium text-on-surface cursor-pointer transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isCustomer = msg.sender === "customer";
              return (
                <div
                  key={msg.messageId}
                  className={`flex flex-col ${
                    isCustomer ? "items-end" : "items-start"
                  }`}
                >
                  <span className="text-[10.5px] font-semibold text-on-surface-variant px-1 mb-0.5">
                    {isCustomer
                      ? msg.senderName || t("คุณ", "我")
                      : `${msg.senderName || t("พนักงานร้าน", "店员")} · ${storeName}`}
                  </span>
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed shadow-2xs ${
                      isCustomer
                        ? "bg-primary text-on-primary rounded-br-md"
                        : "bg-white text-on-surface border border-outline-variant/45 rounded-bl-md"
                    }`}
                  >
                    {msg.productName && (
                      <div
                        className={`mb-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 ${
                          isCustomer
                            ? "bg-white/20 text-on-primary"
                            : "bg-primary-fixed/50 text-on-primary-fixed"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          shopping_bag
                        </span>
                        <span className="truncate">
                          {msg.productSku ? `[${msg.productSku}] ` : ""}
                          {msg.productName}
                        </span>
                      </div>
                    )}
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

        {/* Attached Product Reference Banner */}
        {attachedProduct && (
          <div className="px-3 py-2 bg-primary-fixed/40 border-t border-primary/20 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 text-[12px]">
              <span className="material-symbols-outlined text-[16px] text-primary shrink-0">
                shopping_bag
              </span>
              <span className="font-semibold text-on-surface truncate">
                {t("สอบถามรุ่น:", "咨询商品:")} [{attachedProduct.sku}]{" "}
                {attachedProduct.name}
              </span>
            </div>
            <button
              type="button"
              onClick={onClearAttachedProduct}
              aria-label={t("ยกเลิกแนบสินค้า", "取消关联商品")}
              className="w-7 h-7 rounded-lg hover:bg-white/60 text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="px-3.5 py-2 bg-error-container text-on-error-container text-[12px] font-medium">
            {errorMsg}
          </div>
        )}

        {/* Message Input Bar */}
        <form
          onSubmit={(e) => void handleSend(e)}
          className="p-2.5 sm:p-3 bg-white border-t border-outline-variant/45 flex items-center gap-2"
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
            disabled={sending || !inputText.trim()}
            className="h-11 px-4 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[13px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">
              {sending ? "progress_activity" : "send"}
            </span>
            <span className="hidden sm:inline">{t("ส่ง", "发送")}</span>
          </button>
        </form>
      </div>
    </section>
  );
}
