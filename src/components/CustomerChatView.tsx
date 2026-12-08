import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { RoleMode, ShopChatMessage, ShopChatThread } from "../types";
import {
  deleteShopChatThread,
  markShopChatReadByStaff,
  sendStaffChatReply,
  subscribeShopChatMessages,
} from "../services/firestoreService";

interface CustomerChatViewProps {
  role: RoleMode;
  ownerName: string;
  cloudUid?: string | null;
  shopToken: string;
  threads: ShopChatThread[];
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

  const handleSendReply = async (e?: FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    if (!cloudUid || !shopToken || !activeThread || sending) return;
    const textToSend = (overrideText ?? replyText).trim();
    if (!textToSend) return;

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
        currentUnreadByCustomer: activeThread.unreadByCustomer,
      });
      if (ok) {
        setReplyText("");
      } else {
        onNotify?.("ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", "error");
      }
    } finally {
      setSending(false);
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

  const quickReplies = [
    "สวัสดีค่ะ มีสินค้าพร้อมส่งค่ะ สามารถกดสั่งซื้อได้เลยนะคะ",
    "สักครู่นะคะ ทางร้านกำลังเช็กสต็อกและสีให้ค่ะ",
    "ได้รับออเดอร์เรียบร้อยแล้วค่ะ กำลังจัดเตรียมสินค้าให้นะคะ",
    "จัดส่งสินค้าให้แล้วนะคะ สามารถดูเลขพัสดุในเมนูออเดอร์ของฉันได้เลยค่ะ",
  ];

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
              ตอบคำถามลูกค้าจากลิงก์สั่งซื้อแบบเรียลไทม์ (ใช้งานได้ทั้งเจ้าของร้านและพนักงาน)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
              className="w-28 sm:w-36 bg-transparent font-semibold text-on-surface focus:outline-none"
            />
          </label>
        </div>
      </div>

      {/* Main Split Inbox Layout */}
      <div className="rounded-2xl border border-outline-variant/55 bg-white shadow-2xs overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[520px] max-h-[74dvh]">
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
                ข้อความที่คุณตอบกลับจะไปแสดงที่หน้าแชทของลูกค้าแบบเรียลไทม์ทันที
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
                    return (
                      <div
                        key={msg.messageId}
                        className={`flex flex-col ${
                          isStaff ? "items-end" : "items-start"
                        }`}
                      >
                        <span className="text-[10.5px] font-semibold text-on-surface-variant px-1 mb-0.5">
                          {msg.senderName}
                        </span>
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed shadow-2xs ${
                            isStaff
                              ? "bg-primary text-on-primary rounded-br-md"
                              : "bg-white text-on-surface border border-outline-variant/45 rounded-bl-md"
                          }`}
                        >
                          {msg.productName && (
                            <div
                              className={`mb-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 ${
                                isStaff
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

              {/* Quick Reply Chips */}
              <div className="px-3 pt-2 pb-1 bg-white border-t border-outline-variant/35 flex items-center gap-1.5 overflow-x-auto">
                {quickReplies.map((qr) => (
                  <button
                    key={qr}
                    type="button"
                    onClick={() => setReplyText(qr)}
                    className="px-2.5 py-1 rounded-full bg-surface-container-low hover:bg-primary-fixed/50 border border-outline-variant/45 text-[11px] font-medium text-on-surface whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {qr.slice(0, 34)}...
                  </button>
                ))}
              </div>

              {/* Reply Input */}
              <form
                onSubmit={(e) => void handleSendReply(e)}
                className="p-2.5 sm:p-3 bg-white flex items-center gap-2"
              >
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
                  disabled={sending || !replyText.trim()}
                  className="h-11 px-4 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[13px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed"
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
    </section>
  );
}
