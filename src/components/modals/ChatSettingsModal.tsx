import { useEffect, useState } from "react";
import { ShopChatKeywordRule, ShopChatSettings } from "../../types";

interface ChatSettingsModalProps {
  open: boolean;
  settings: ShopChatSettings;
  saving: boolean;
  onClose: () => void;
  onSave: (next: ShopChatSettings) => Promise<void> | void;
}

type SettingsTab = "auto" | "keywords" | "quick";

export function ChatSettingsModal({
  open,
  settings,
  saving,
  onClose,
  onSave,
}: ChatSettingsModalProps) {
  const [activeSection, setActiveSection] = useState<SettingsTab>("auto");
  const [draft, setDraft] = useState<ShopChatSettings>(settings);
  const [newKeyword, setNewKeyword] = useState("");
  const [newKeywordReply, setNewKeywordReply] = useState("");
  const [newQuickReply, setNewQuickReply] = useState("");

  useEffect(() => {
    if (open) {
      setDraft({
        ...settings,
        keywordReplies: (settings.keywordReplies || []).map((r) => ({ ...r })),
        quickReplies: [...(settings.quickReplies || [])],
      });
      setNewKeyword("");
      setNewKeywordReply("");
      setNewQuickReply("");
    }
  }, [open, settings]);

  if (!open) return null;

  const handleAddKeywordRule = () => {
    const kw = newKeyword.trim().slice(0, 120);
    const reply = newKeywordReply.trim().slice(0, 500);
    if (!kw || !reply) return;
    if (draft.keywordReplies.length >= 15) return;
    const nextRule: ShopChatKeywordRule = {
      id: `kw-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      keyword: kw,
      reply,
    };
    setDraft((prev) => ({
      ...prev,
      keywordReplies: [...prev.keywordReplies, nextRule],
    }));
    setNewKeyword("");
    setNewKeywordReply("");
  };

  const handleRemoveKeywordRule = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      keywordReplies: prev.keywordReplies.filter((r) => r.id !== id),
    }));
  };

  const handleAddQuickReply = () => {
    const text = newQuickReply.trim().slice(0, 250);
    if (!text || draft.quickReplies.length >= 12) return;
    setDraft((prev) => ({
      ...prev,
      quickReplies: [...prev.quickReplies, text],
    }));
    setNewQuickReply("");
  };

  const handleRemoveQuickReply = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      quickReplies: prev.quickReplies.filter((_, i) => i !== idx),
    }));
  };

  const handleSubmit = async () => {
    await onSave(draft);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ตั้งค่าการตอบแชทลูกค้า"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-outline-variant/45 flex flex-col max-h-[88dvh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-outline-variant/40 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]">tune</span>
            </div>
            <div className="min-w-0">
              <h2 className="text-[15.5px] font-bold text-on-surface truncate leading-tight">
                ตั้งค่าตอบแชทอัตโนมัติ & ข้อความด่วน
              </h2>
              <p className="text-[11.5px] text-on-surface-variant truncate">
                ระบบจะช่วยตอบลูกค้าหน้าร้านให้อัตโนมัติแม้พนักงานยังไม่ว่างตอบ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างตั้งค่าแชท"
            className="w-9 h-9 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Section Switcher Tabs */}
        <div className="px-4 pt-3 pb-2 bg-surface-container-low/40 border-b border-outline-variant/35 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: "auto", label: "ตอบอัตโนมัติ", icon: "bolt" },
              {
                id: "keywords",
                label: `ตอบตามคำค้นหา (${draft.keywordReplies.length})`,
                icon: "auto_awesome",
              },
              {
                id: "quick",
                label: `ข้อความตอบด่วน (${draft.quickReplies.length})`,
                icon: "quickreply",
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSection(tab.id)}
              className={`h-9 px-3 rounded-xl text-[12.5px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeSection === tab.id
                  ? "bg-primary text-on-primary shadow-2xs"
                  : "bg-white border border-outline-variant/50 text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">
                {tab.icon}
              </span>
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          {activeSection === "auto" && (
            <>
              {/* Master Auto-Reply Switch */}
              <div className="rounded-xl border border-outline-variant/50 bg-surface-container-low/40 p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-bold text-on-surface">
                    เปิดใช้งานระบบตอบแชทอัตโนมัติ
                  </p>
                  <p className="text-[11.5px] text-on-surface-variant mt-0.5">
                    เมื่อเปิดไว้ ระบบจะตอบคำถามตามคีย์เวิร์ด ตอบนอกเวลา และตอบทักทายเมื่อลูกค้าทักมาอัตโนมัติ
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.autoReplyEnabled}
                  onClick={() =>
                    setDraft((p) => ({
                      ...p,
                      autoReplyEnabled: !p.autoReplyEnabled,
                    }))
                  }
                  className={`relative w-12 h-7 rounded-full transition-colors shrink-0 cursor-pointer ${
                    draft.autoReplyEnabled ? "bg-primary" : "bg-outline-variant"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                      draft.autoReplyEnabled ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              {/* Welcome Banner Message */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[12.5px] font-bold text-on-surface">
                  ข้อความต้อนรับหน้าแชท (แสดงด้านบนทันทีเมื่อลูกค้าเปิดแท็บแชท)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={draft.welcomeMessage}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, welcomeMessage: e.target.value }))
                  }
                  placeholder="เช่น สวัสดีค่ะ สอบถามสต็อก สี ขนาด หรือส่งรูปมาถามได้เลยนะคะ"
                  className="w-full rounded-xl border border-outline-variant/55 bg-white px-3 py-2 text-[13px] text-on-surface focus:outline-none focus:border-primary resize-none"
                />
              </div>

              {/* First Message Auto-Reply */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[12.5px] font-bold text-on-surface">
                  ข้อความตอบอัตโนมัติเมื่อลูกค้าทักมาครั้งแรก
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={draft.firstMessageAutoReply}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      firstMessageAutoReply: e.target.value,
                    }))
                  }
                  placeholder="เช่น ขอบคุณที่ทักมานะคะ พนักงานได้รับข้อความแล้ว จะรีบตอบกลับให้เร็วที่สุดค่ะ"
                  className="w-full rounded-xl border border-outline-variant/55 bg-white px-3 py-2 text-[13px] text-on-surface focus:outline-none focus:border-primary resize-none"
                />
                <span className="text-[11px] text-on-surface-variant">
                  จะส่งอัตโนมัติเมื่อลูกค้าส่งข้อความแรก (และเว้นช่วงไม่ส่งซ้ำถี่เกินไป)
                </span>
              </div>

              {/* Out-of-Hours Auto-Reply */}
              <div className="rounded-xl border border-outline-variant/50 p-3.5 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-on-surface flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[17px] text-primary">
                        schedule
                      </span>
                      <span>ตอบอัตโนมัตินอกเวลาทำการ</span>
                    </p>
                    <p className="text-[11.5px] text-on-surface-variant">
                      แจ้งเวลาเปิด-ปิดร้านอัตโนมัติเมื่อลูกค้าทักมานอกเวลา
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.outOfHoursEnabled}
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        outOfHoursEnabled: !p.outOfHoursEnabled,
                      }))
                    }
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
                      draft.outOfHoursEnabled
                        ? "bg-primary"
                        : "bg-outline-variant"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        draft.outOfHoursEnabled
                          ? "translate-x-5"
                          : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {draft.outOfHoursEnabled && (
                  <div className="flex flex-col gap-2.5 pt-1 border-t border-outline-variant/30">
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="flex flex-col gap-1 text-[11.5px] font-semibold text-on-surface-variant">
                        <span>เวลาเปิดร้าน</span>
                        <input
                          type="time"
                          value={draft.businessHoursStart}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              businessHoursStart: e.target.value,
                            }))
                          }
                          className="h-9 px-2.5 rounded-lg border border-outline-variant/55 bg-white text-[13px] font-mono text-on-surface"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11.5px] font-semibold text-on-surface-variant">
                        <span>เวลาปิดร้าน</span>
                        <input
                          type="time"
                          value={draft.businessHoursEnd}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              businessHoursEnd: e.target.value,
                            }))
                          }
                          className="h-9 px-2.5 rounded-lg border border-outline-variant/55 bg-white text-[13px] font-mono text-on-surface"
                        />
                      </label>
                    </div>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={draft.outOfHoursMessage}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          outOfHoursMessage: e.target.value,
                        }))
                      }
                      placeholder="ข้อความแจ้งลูกค้านอกเวลาทำการ..."
                      className="w-full rounded-xl border border-outline-variant/55 bg-white px-3 py-2 text-[12.5px] text-on-surface focus:outline-none focus:border-primary resize-none"
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {activeSection === "keywords" && (
            <>
              <div className="rounded-xl border border-outline-variant/45 bg-surface-container-low/40 p-3 flex flex-col gap-2">
                <p className="text-[12.5px] font-bold text-on-surface">
                  เพิ่มกฎตอบอัตโนมัติตามคำค้นหา (สูงสุด 15 กฎ)
                </p>
                <input
                  type="text"
                  maxLength={120}
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                  placeholder="คำที่ลูกค้าพิมพ์ (คั่นหลายคำด้วยเครื่องหมายจุลภาค เช่น ค่าส่ง,ส่งกี่วัน,รอบส่ง)"
                  className="h-10 px-3 rounded-xl bg-white border border-outline-variant/55 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                />
                <textarea
                  rows={2}
                  maxLength={500}
                  value={newKeywordReply}
                  onChange={(e) => setNewKeywordReply(e.target.value)}
                  placeholder="ข้อความที่จะให้ระบบตอบกลับอัตโนมัติทันที..."
                  className="w-full rounded-xl bg-white border border-outline-variant/55 px-3 py-2 text-[12.5px] text-on-surface focus:outline-none focus:border-primary resize-none"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={
                      !newKeyword.trim() ||
                      !newKeywordReply.trim() ||
                      draft.keywordReplies.length >= 15
                    }
                    onClick={handleAddKeywordRule}
                    className="h-9 px-3.5 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[12px] font-bold flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      add
                    </span>
                    <span>เพิ่มกฎตอบอัตโนมัติ</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {draft.keywordReplies.length === 0 ? (
                  <p className="text-center text-[12.5px] text-on-surface-variant py-6">
                    ยังไม่มีกฎตอบตามคำค้นหา ลองเพิ่มด้านบนได้เลยค่ะ
                  </p>
                ) : (
                  draft.keywordReplies.map((rule) => (
                    <div
                      key={rule.id}
                      className="rounded-xl border border-outline-variant/45 bg-white p-3 flex items-start justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-bold text-primary">
                          คำค้นหา: {rule.keyword}
                        </p>
                        <p className="text-[12.5px] text-on-surface mt-1 whitespace-pre-wrap break-words">
                          {rule.reply}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveKeywordRule(rule.id)}
                        aria-label="ลบกฎคำค้นหา"
                        className="w-8 h-8 rounded-lg hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[17px]">
                          delete
                        </span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {activeSection === "quick" && (
            <>
              <div className="rounded-xl border border-outline-variant/45 bg-surface-container-low/40 p-3 flex flex-col gap-2">
                <p className="text-[12.5px] font-bold text-on-surface">
                  ข้อความตอบด่วนสำหรับพนักงาน (สูงสุด 12 ข้อความ)
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={250}
                    value={newQuickReply}
                    onChange={(e) => setNewQuickReply(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddQuickReply();
                      }
                    }}
                    placeholder="พิมพ์ข้อความตอบด่วนที่ใช้บ่อย เช่น มีพร้อมส่งทุกสีค่ะ..."
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-white border border-outline-variant/55 text-[12.5px] text-on-surface focus:outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    disabled={
                      !newQuickReply.trim() || draft.quickReplies.length >= 12
                    }
                    onClick={handleAddQuickReply}
                    className="h-10 px-3.5 rounded-xl bg-primary hover:bg-primary-dim disabled:bg-surface-container disabled:text-on-surface-variant text-on-primary text-[12px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      add
                    </span>
                    <span>เพิ่ม</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {draft.quickReplies.length === 0 ? (
                  <p className="text-center text-[12.5px] text-on-surface-variant py-6">
                    ยังไม่มีข้อความตอบด่วน
                  </p>
                ) : (
                  draft.quickReplies.map((qr, idx) => (
                    <div
                      key={`${idx}-${qr.slice(0, 16)}`}
                      className="rounded-xl border border-outline-variant/45 bg-white px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <p className="text-[12.5px] text-on-surface flex-1 min-w-0 break-words">
                        {qr}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleRemoveQuickReply(idx)}
                        aria-label="ลบข้อความตอบด่วน"
                        className="w-8 h-8 rounded-lg hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[17px]">
                          delete
                        </span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-outline-variant/40 bg-white flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface text-[13px] font-semibold cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSubmit()}
            className="h-10 px-5 rounded-xl bg-primary hover:bg-primary-dim disabled:opacity-60 text-on-primary text-[13px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">
              {saving ? "progress_activity" : "save"}
            </span>
            <span>{saving ? "กำลังบันทึก..." : "บันทึกการตั้งค่าแชท"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
