import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { OrderChangeRequest, RoleMode, StockApprovalRequest } from "../types";
import { getThumbnailImageUrl, uploadPhoto } from "../utils/image";

interface SettingsViewProps {
  role: RoleMode;
  ownerName: string;
  onUpdateOwnerName: (name: string) => void;
  storeLogoUrl?: string;
  onUpdateStoreLogo?: (logoUrl: string) => void;
  ownerPin: string;
  onChangeOwnerPin: (newPin: string) => void;
  promptPayId: string;
  promptPayName: string;
  onUpdatePromptPayConfig: (promptPayId: string, promptPayName: string) => void;
  shopEnabled: boolean;
  onToggleShopEnabled: (enabled: boolean) => void;
  onOpenShareShopLink: () => void;
  onSyncCustomerShopLink: () => Promise<void>;
  isSyncingCustomerShopLink: boolean;
  soundEnabled: boolean;
  remindReadyToShip: boolean;
  onToggleSound: () => void;
  onToggleRemindReadyToShip: () => void;
  onTestSound: () => void;
  onTestChatSound?: () => void;
  webPushSupported?: boolean;
  webPushRequiresIOSHomeScreen?: boolean;
  webPushPermission?: NotificationPermission | "unsupported";
  webPushSubscribed?: boolean;
  webPushDeviceCount?: number;
  webPushBusy?: boolean;
  onToggleWebPush?: () => void;
  onTestWebPush?: () => void;
  onOpenPwaInstallGuide?: () => void;
  approvalRequests: StockApprovalRequest[];
  onApproveStockRequest: (reqId: string, approved: boolean) => void;
  onDeleteApprovalRequest: (reqId: string) => void;
  onClearAllApprovals: () => void;
  orderChangeRequests?: OrderChangeRequest[];
  onApproveOrderChangeRequest?: (reqId: string, approved: boolean) => void;
  onDeleteOrderChangeRequest?: (reqId: string) => void;
  cloudStatus: "connected" | "connecting" | "local";
  cloudUserEmail?: string | null;
  cloudUserName?: string | null;
  lastSyncedLabel: string;
  isSyncingCloudAll: boolean;
  onRefreshCloudData: () => void;
  onSyncAllToCloud: () => void;
  onClearCache: () => Promise<void>;
  updateAvailable?: boolean;
  isCheckingUpdate?: boolean;
  isUpdatingApp?: boolean;
  onCheckAndUpdateApp?: () => Promise<void>;
  onChangeLoginPassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<void>;
  onDisconnectCloud: () => void;
  onSwitchToStaff: () => void;
  onOpenOwnerLogin: () => void;
  backupCounts: {
    products: number;
    orders: number;
    customers: number;
    stockInRecords: number;
  };
  lastJsonBackupLabel?: string | null;
  onExportStoreBackupJson: () => void;
  onImportStoreBackupJson: (file: File) => Promise<void>;
  legacyBackupInfo?: {
    productsCount: number;
    imagesCount: number;
    costsCount: number;
    ordersCount: number;
  } | null;
  onRestoreLegacyDeviceCache?: () => Promise<void>;
  isStandalone: boolean;
  onInstallApp: () => void;
  onNotify: (msg: string, icon?: string) => void;
}

export function SettingsView({
  role,
  ownerName,
  onUpdateOwnerName,
  storeLogoUrl = "",
  onUpdateStoreLogo,
  ownerPin,
  onChangeOwnerPin,
  promptPayId,
  promptPayName,
  onUpdatePromptPayConfig,
  shopEnabled,
  onToggleShopEnabled,
  onOpenShareShopLink,
  onSyncCustomerShopLink,
  isSyncingCustomerShopLink,
  soundEnabled,
  remindReadyToShip,
  onToggleSound,
  onToggleRemindReadyToShip,
  onTestSound,
  onTestChatSound,
  webPushSupported = false,
  webPushRequiresIOSHomeScreen = false,
  webPushPermission = "default",
  webPushSubscribed = false,
  webPushDeviceCount = 0,
  webPushBusy = false,
  onToggleWebPush,
  onTestWebPush,
  onOpenPwaInstallGuide,
  approvalRequests,
  onApproveStockRequest,
  onDeleteApprovalRequest,
  onClearAllApprovals,
  orderChangeRequests = [],
  onApproveOrderChangeRequest,
  onDeleteOrderChangeRequest,
  cloudStatus,
  cloudUserEmail,
  cloudUserName,
  lastSyncedLabel,
  isSyncingCloudAll,
  onRefreshCloudData,
  onSyncAllToCloud,
  onClearCache,
  updateAvailable = false,
  isCheckingUpdate = false,
  isUpdatingApp = false,
  onCheckAndUpdateApp,
  onChangeLoginPassword,
  onDisconnectCloud,
  onSwitchToStaff,
  onOpenOwnerLogin,
  backupCounts,
  lastJsonBackupLabel,
  onExportStoreBackupJson,
  onImportStoreBackupJson,
  legacyBackupInfo,
  onRestoreLegacyDeviceCache,
  isStandalone,
  onInstallApp,
  onNotify,
}: SettingsViewProps) {
  const isOwner = role === "owner";

  // Store name & PromptPay form state
  const [storeNameInput, setStoreNameInput] = useState(ownerName);
  const [ppIdInput, setPpIdInput] = useState(promptPayId);
  const [ppNameInput, setPpNameInput] = useState(promptPayName);

  // PIN change form
  const [showPinForm, setShowPinForm] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinError, setPinError] = useState("");

  // Password change form
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPwd, setCurrentPwd] = useState("");
  const [nextPwd, setNextPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdError, setPwdError] = useState("");
  const [isChangingPwd, setIsChangingPwd] = useState(false);

  // Action busy states
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [isImportingJson, setIsImportingJson] = useState(false);
  const [isRestoringLegacy, setIsRestoringLegacy] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const logoFileInputRef = useRef<HTMLInputElement>(null);

  const pendingApprovals = approvalRequests.filter((r) => r.status === "pending");

  useEffect(() => {
    setStoreNameInput(ownerName);
  }, [ownerName]);

  useEffect(() => {
    setPpIdInput(promptPayId);
    setPpNameInput(promptPayName);
  }, [promptPayId, promptPayName]);

  const handleSaveStoreProfile = (e: FormEvent) => {
    e.preventDefault();
    const cleanStore = storeNameInput.trim().slice(0, 80);
    if (!cleanStore) {
      onNotify("กรุณาระบุชื่อร้านค้าหรือชื่อเจ้าของร้าน", "error");
      return;
    }
    if (cleanStore !== ownerName) {
      onUpdateOwnerName(cleanStore);
    }
    const cleanPpId = ppIdInput.replace(/[^\d-]/g, "").slice(0, 20);
    const cleanPpName = ppNameInput.trim().slice(0, 80);
    if (cleanPpId !== promptPayId || cleanPpName !== promptPayName) {
      onUpdatePromptPayConfig(cleanPpId, cleanPpName);
    } else if (cleanStore === ownerName) {
      onNotify("ข้อมูลร้านค้าเป็นปัจจุบันแล้ว", "check_circle");
    }
  };

  const handleStoreLogoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !isOwner || !onUpdateStoreLogo) return;
    setIsUploadingLogo(true);
    try {
      const uploaded = await uploadPhoto(file, {
        folder: "general",
        maxDimension: 512,
        quality: 0.85,
      });
      if (!uploaded.url || uploaded.url.startsWith("data:")) {
        onNotify(
          "อัปโหลดรูปโลโก้ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง",
          "error"
        );
        return;
      }
      onUpdateStoreLogo(uploaded.url);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "อัปโหลดโลโก้ร้านไม่สำเร็จ",
        "error"
      );
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleSubmitPinChange = (e: FormEvent) => {
    e.preventDefault();
    setPinError("");
    if (currentPin !== ownerPin) {
      setPinError("รหัส PIN เดิมไม่ถูกต้อง");
      return;
    }
    if (!/^\d{4}$/.test(nextPin)) {
      setPinError("รหัส PIN ใหม่ต้องเป็นตัวเลข 4 หลัก");
      return;
    }
    if (nextPin !== confirmPin) {
      setPinError("ยืนยันรหัส PIN ใหม่ไม่ตรงกัน");
      return;
    }
    onChangeOwnerPin(nextPin);
    setCurrentPin("");
    setNextPin("");
    setConfirmPin("");
    setShowPinForm(false);
  };

  const handleSubmitPasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setPwdError("");
    if (!currentPwd || currentPwd.length < 6) {
      setPwdError("กรุณากรอกรหัสผ่านเดิมให้ถูกต้อง");
      return;
    }
    if (nextPwd.length < 6) {
      setPwdError("รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร");
      return;
    }
    if (nextPwd !== confirmPwd) {
      setPwdError("ยืนยันรหัสผ่านใหม่ไม่ตรงกัน");
      return;
    }
    setIsChangingPwd(true);
    try {
      await onChangeLoginPassword(currentPwd, nextPwd);
      setCurrentPwd("");
      setNextPwd("");
      setConfirmPwd("");
      setShowPasswordForm(false);
    } catch (err) {
      setPwdError(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถเปลี่ยนรหัสผ่านได้ กรุณาลองใหม่"
      );
    } finally {
      setIsChangingPwd(false);
    }
  };

  const handleJsonImportChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIsImportingJson(true);
    try {
      await onImportStoreBackupJson(file);
    } finally {
      setIsImportingJson(false);
    }
  };

  return (
    <div className="flex flex-col w-full gap-4 pb-6 max-w-3xl mx-auto">
      {/* Page Header */}
      <section className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[20px] sm:text-[22px] font-bold text-on-surface tracking-tight flex items-center gap-2">
            <span className="material-symbols-outlined text-primary text-[24px]">
              settings
            </span>
            <span>ตั้งค่าร้านค้าและระบบ</span>
          </h1>
          <p className="text-[12.5px] text-on-surface-variant mt-0.5">
            จัดการข้อมูลร้าน พร้อมเพย์ ลิงก์ลูกค้า การแจ้งเตือน ความปลอดภัย และแคชแอป
          </p>
        </div>
        <span
          className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-bold ${
            cloudStatus === "connected"
              ? "bg-secondary-container text-on-secondary-container"
              : "bg-surface-container text-on-surface-variant"
          }`}
        >
          <span className="material-symbols-outlined text-[15px]">
            {cloudStatus === "connected" ? "cloud_done" : "cloud_off"}
          </span>
          <span>{cloudStatus === "connected" ? "ซิงค์คลาวด์แล้ว" : "โหมดออฟไลน์"}</span>
        </span>
      </section>

      {/* Pending Stock Adjustment Approvals (shown when there are requests) */}
      {approvalRequests.length > 0 && (
        <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]">
                  fact_check
                </span>
              </span>
              <div>
                <h2 className="text-[15px] font-bold text-on-surface">
                  คำขออนุมัติปรับสต็อกจากพนักงาน ({pendingApprovals.length} รอตรวจ)
                </h2>
                <p className="text-[11.5px] text-on-surface-variant">
                  {isOwner
                    ? "กดอนุมัติหรือปฏิเสธคำขอปรับยอดสต็อกได้ที่นี่"
                    : "สลับเป็นโหมดเจ้าของร้านด้านบนเพื่ออนุมัติคำขอ"}
                </p>
              </div>
            </div>
            {isOwner && approvalRequests.length > 1 && (
              <button
                type="button"
                onClick={onClearAllApprovals}
                className="h-9 px-3 rounded-lg bg-surface-container text-[12px] font-semibold text-on-surface-variant hover:text-error cursor-pointer shrink-0"
              >
                ล้างทั้งหมด
              </button>
            )}
          </div>

          <div className="divide-y divide-outline-variant/30">
            {approvalRequests.slice(0, 20).map((req) => (
              <div
                key={req.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-on-surface truncate">
                    {req.productName}{" "}
                    <span className="text-[11px] font-mono text-primary">
                      ({req.sku})
                    </span>
                  </p>
                  <p className="text-[12px] text-on-surface-variant">
                    ปรับยอด {req.currentStock} →{" "}
                    <strong className="text-on-surface">{req.requestedStock}</strong>{" "}
                    ชิ้น · {req.reason}
                  </p>
                  <p className="text-[11px] text-on-surface-variant/80">
                    โดย {req.requestedBy} · {req.createdAt}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {req.status === "pending" && isOwner ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onApproveStockRequest(req.id, true)}
                        className="h-9 px-3 rounded-lg bg-secondary text-on-secondary text-[12px] font-bold cursor-pointer"
                      >
                        อนุมัติ
                      </button>
                      <button
                        type="button"
                        onClick={() => onApproveStockRequest(req.id, false)}
                        className="h-9 px-3 rounded-lg bg-error-container text-error text-[12px] font-bold cursor-pointer"
                      >
                        ปฏิเสธ
                      </button>
                    </>
                  ) : (
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                        req.status === "approved"
                          ? "bg-secondary-container text-on-secondary-container"
                          : req.status === "rejected"
                            ? "bg-error-container text-error"
                            : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {req.status === "approved"
                        ? "อนุมัติแล้ว"
                        : req.status === "rejected"
                          ? "ปฏิเสธแล้ว"
                          : "รอเจ้าของร้าน"}
                    </span>
                  )}
                  {isOwner && (
                    <button
                      type="button"
                      aria-label="ลบรายการคำขอ"
                      onClick={() => onDeleteApprovalRequest(req.id)}
                      className="w-9 h-9 rounded-lg bg-surface-container-low hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        delete
                      </span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Order Exchange & Return Approval Requests */}
      {orderChangeRequests.length > 0 && (
        <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]">
                  autorenew
                </span>
              </span>
              <div>
                <h2 className="text-[15px] font-bold text-on-surface">
                  คำขออนุมัติเปลี่ยน / คืนสินค้า (
                  {orderChangeRequests.filter((r) => r.status === "pending").length}{" "}
                  รอตรวจ)
                </h2>
                <p className="text-[11.5px] text-on-surface-variant">
                  {isOwner
                    ? "ตรวจสอบเหตุผลและกดอนุมัติหรือปฏิเสธคำขอเปลี่ยน/คืนสินค้าได้ที่นี่"
                    : "สลับเป็นโหมดเจ้าของร้านด้านบนเพื่ออนุมัติคำขอ"}
                </p>
              </div>
            </div>
          </div>

          <div className="divide-y divide-outline-variant/30">
            {orderChangeRequests.slice(0, 30).map((req) => {
              const typeLabel =
                req.type === "return"
                  ? "คืนสินค้าเข้าคลัง"
                  : req.type === "exchange_different"
                    ? "เปลี่ยนรหัสสินค้าในบิล"
                    : "เปลี่ยนสินค้ารหัสเดิม (ใบเดิม)";
              return (
                <div
                  key={req.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold ${
                          req.type === "return"
                            ? "bg-error-container text-error"
                            : req.type === "exchange_different"
                              ? "bg-primary-fixed text-on-primary-fixed"
                              : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {typeLabel}
                      </span>
                      <span className="text-[13px] font-bold text-on-surface">
                        #{req.orderId} · {req.customerName}
                      </span>
                      {req.items.length > 1 && (
                        <span className="text-[11px] font-semibold text-on-surface-variant tabular-nums">
                          · {req.items.length} รายการ
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-on-surface space-y-0.5">
                      {req.items.map((it, itemIdx) => {
                        const repSku =
                          it.replacementSku ||
                          (req.items.length === 1
                            ? req.replacementSku
                            : undefined);
                        const repName =
                          it.replacementProductName ||
                          (req.items.length === 1
                            ? req.replacementProductName
                            : undefined);
                        const repColor = it.replacementSku
                          ? it.replacementColorName
                          : req.items.length === 1
                            ? req.replacementColorName
                            : undefined;
                        return (
                          <p key={`${it.productId}-${it.itemIndex}-${itemIdx}`}>
                            {itemIdx === 0 && req.items.length === 1
                              ? "สินค้า: "
                              : `${itemIdx + 1}. `}
                            <strong>
                              {it.name} ({it.sku}
                              {it.colorName ? ` · ${it.colorName}` : ""}) ×
                              {it.quantity}
                            </strong>
                            {req.type === "exchange_different" && repSku && (
                              <>
                                {" → "}
                                <strong className="text-primary">
                                  {repName} ({repSku}
                                  {repColor ? ` · ${repColor}` : ""})
                                </strong>
                              </>
                            )}
                          </p>
                        );
                      })}
                    </div>
                    <p className="text-[12px] text-on-surface-variant">
                      เหตุผล: <span className="text-on-surface">{req.reason}</span>
                    </p>
                    <p className="text-[11px] text-on-surface-variant/85">
                      แจ้งโดย {req.requestedBy} · {req.createdAt}
                      {req.resolvedBy ? ` · ตรวจโดย ${req.resolvedBy}` : ""}
                      {req.exchangeDeliveredBy
                        ? ` · ส่งเปลี่ยนโดย ${req.exchangeDeliveredBy}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {req.status === "pending" &&
                    isOwner &&
                    onApproveOrderChangeRequest ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onApproveOrderChangeRequest(req.id, true)}
                          className="h-9 px-3 rounded-lg bg-secondary text-on-secondary text-[12px] font-bold cursor-pointer"
                        >
                          อนุมัติ
                        </button>
                        <button
                          type="button"
                          onClick={() => onApproveOrderChangeRequest(req.id, false)}
                          className="h-9 px-3 rounded-lg bg-error-container text-error text-[12px] font-bold cursor-pointer"
                        >
                          ปฏิเสธ
                        </button>
                      </>
                    ) : (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          req.status === "completed" ||
                          (req.status === "approved" && req.type === "return")
                            ? "bg-secondary-container text-on-secondary-container"
                            : req.status === "approved"
                              ? "bg-sky-100 text-sky-900"
                              : req.status === "rejected"
                                ? "bg-error-container text-error"
                                : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {req.status === "completed"
                          ? "ส่งเปลี่ยนเสร็จแล้ว"
                          : req.status === "approved" && req.type === "return"
                            ? "อนุมัติแล้ว (คืนเข้าคลัง)"
                            : req.status === "approved"
                              ? "อนุมัติแล้ว (รอส่งเปลี่ยน)"
                              : req.status === "rejected"
                                ? "ปฏิเสธแล้ว"
                                : "รอเจ้าของร้าน"}
                      </span>
                    )}
                    {isOwner && onDeleteOrderChangeRequest && (
                      <button
                        type="button"
                        aria-label="ลบคำขอเปลี่ยน/คืนสินค้า"
                        onClick={() => onDeleteOrderChangeRequest(req.id)}
                        className="w-9 h-9 rounded-lg bg-surface-container-low hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          delete
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 1. Store Profile & PromptPay */}
      <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-xl bg-primary-fixed text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]">storefront</span>
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-on-surface">
              ข้อมูลร้านค้า & บัญชีพร้อมเพย์
            </h2>
            <p className="text-[11.5px] text-on-surface-variant">
              ใช้แสดงบนหน้าร้านลูกค้า ลิงก์ติดตามออเดอร์ และคิวอาร์โค้ดรับเงิน
            </p>
          </div>
        </div>

        {/* Store Logo Preview & Upload */}
        <div className="p-3 sm:p-3.5 rounded-xl bg-surface-container-low/70 border border-outline-variant/45 flex items-start sm:items-center gap-3">
          <img
            src={getThumbnailImageUrl(storeLogoUrl) || "/icon.svg"}
            alt="โลโก้ร้านค้า"
            width={56}
            height={56}
            decoding="async"
            onError={(e) => {
              const target = e.currentTarget;
              if (!target.src.endsWith("/icon.svg")) {
                target.src = "/icon.svg";
              }
            }}
            className="w-14 h-14 rounded-xl object-cover bg-white border border-outline-variant/60 shadow-2xs shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-on-surface">
              โลโก้ร้านค้า
            </p>
            <p className="text-[11.5px] text-on-surface-variant leading-snug mt-0.5">
              แสดงข้างหน้าชื่อร้าน ร้านจง Dénew Bag Store ด้านบนทุกหน้า
            </p>
            {isOwner && onUpdateStoreLogo && (
              <div className="flex flex-wrap items-center gap-2 mt-2.5">
                <input
                  ref={logoFileInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  onChange={(e) => void handleStoreLogoFileChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploadingLogo}
                  onClick={() => logoFileInputRef.current?.click()}
                  className="h-9 sm:h-8 px-3 rounded-lg bg-primary text-on-primary text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 transition-transform"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {isUploadingLogo ? "progress_activity" : "add_photo_alternate"}
                  </span>
                  <span>
                    {isUploadingLogo
                      ? "กำลังอัปโหลด..."
                      : storeLogoUrl
                      ? "เปลี่ยนโลโก้ร้าน"
                      : "อัปโหลดโลโก้ร้าน"}
                  </span>
                </button>
                {storeLogoUrl && (
                  <button
                    type="button"
                    disabled={isUploadingLogo}
                    onClick={() => onUpdateStoreLogo("")}
                    className="h-9 sm:h-8 px-2.5 rounded-lg bg-white border border-outline-variant/70 text-on-surface-variant hover:text-error hover:border-error/40 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer active:scale-[0.98] disabled:opacity-60 transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      restart_alt
                    </span>
                    <span>ใช้โลโก้เริ่มต้น</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleSaveStoreProfile} className="space-y-3">
          <div>
            <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
              ชื่อร้านค้า / ชื่อเจ้าของร้าน
            </label>
            <input
              type="text"
              value={storeNameInput}
              onChange={(e) => setStoreNameInput(e.target.value)}
              disabled={!isOwner}
              placeholder="เช่น DénewStock หรือ ร้านจง"
              className="w-full h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[14px] text-on-surface focus:outline-none focus:border-primary disabled:opacity-60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                เบอร์โทร / เลขพร้อมเพย์รับเงิน
              </label>
              <input
                type="tel"
                inputMode="numeric"
                value={ppIdInput}
                onChange={(e) => setPpIdInput(e.target.value)}
                disabled={!isOwner}
                placeholder="เช่น 0812345678"
                className="w-full h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[14px] text-on-surface focus:outline-none focus:border-primary disabled:opacity-60 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-on-surface-variant mb-1">
                ชื่อบัญชีพร้อมเพย์
              </label>
              <input
                type="text"
                value={ppNameInput}
                onChange={(e) => setPpNameInput(e.target.value)}
                disabled={!isOwner}
                placeholder="ชื่อ-นามสกุล หรือชื่อร้าน"
                className="w-full h-11 px-3 rounded-xl bg-surface-container-low border border-outline-variant/50 text-[14px] text-on-surface focus:outline-none focus:border-primary disabled:opacity-60"
              />
            </div>
          </div>

          {isOwner ? (
            <button
              type="submit"
              className="w-full sm:w-auto h-11 px-5 rounded-xl bg-primary text-on-primary font-bold text-[13.5px] flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-transform"
            >
              <span className="material-symbols-outlined text-[18px]">save</span>
              <span>บันทึกข้อมูลร้านค้า</span>
            </button>
          ) : (
            <p className="text-[12px] text-on-surface-variant">
              โหมดพนักงานดูข้อมูลได้อย่างเดียว หากต้องการแก้ไขกรุณาปลดล็อกโหมดเจ้าของร้านด้านล่าง
            </p>
          )}
        </form>
      </section>

      {/* 2. Customer Shop Ordering Link */}
      <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-tertiary-container text-tertiary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]">
                shopping_bag
              </span>
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-on-surface">
                ลิงก์สั่งซื้อสำหรับลูกค้า
              </h2>
              <p className="text-[11.5px] text-on-surface-variant">
                เชื่อมต่อสต็อกสินค้า {backupCounts.products.toLocaleString()} รายการ ไปยังหน้าร้านออนไลน์
              </p>
            </div>
          </div>
          {isOwner && (
            <button
              type="button"
              role="switch"
              aria-checked={shopEnabled}
              onClick={() => onToggleShopEnabled(!shopEnabled)}
              className={`relative w-12 h-7 rounded-full transition-colors shrink-0 cursor-pointer ${
                shopEnabled ? "bg-secondary" : "bg-outline-variant"
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  shopEnabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onOpenShareShopLink}
            className="h-11 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px] text-primary">
              share
            </span>
            <span>แชร์ / คัดลอกลิงก์ร้านค้า</span>
          </button>

          <button
            type="button"
            disabled={isSyncingCustomerShopLink}
            onClick={() => void onSyncCustomerShopLink()}
            className="h-11 px-4 rounded-xl bg-tertiary-container hover:bg-tertiary hover:text-on-tertiary text-on-tertiary-container font-bold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
          >
            <span
              className={`material-symbols-outlined text-[18px] ${
                isSyncingCustomerShopLink ? "animate-spin" : ""
              }`}
            >
              {isSyncingCustomerShopLink ? "progress_activity" : "sync"}
            </span>
            <span>
              {isSyncingCustomerShopLink
                ? "กำลังเชื่อมข้อมูล..."
                : "เชื่อมข้อมูลไปลิงก์ส่งลูกค้า"}
            </span>
          </button>
        </div>
      </section>

      {/* 3. Sound & Push Notifications */}
      <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-xl bg-secondary-container text-secondary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[18px]">
              notifications_active
            </span>
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-on-surface">
              เสียงเตือน & การแจ้งเตือนมือถือ
            </h2>
            <p className="text-[11.5px] text-on-surface-variant">
              แจ้งเตือนเสียงและเด้งหน้าจอมือถือทันทีเมื่อลูกค้าทักแชทหรือสั่งออเดอร์ใหม่
            </p>
          </div>
        </div>

        <div className="divide-y divide-outline-variant/30">
          {/* Background Web Push Notification Row */}
          <div className="py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-[13.5px] font-semibold text-on-surface">
                    แจ้งเตือนเด้งหน้าจอมือถือ (Push Notification)
                  </p>
                  {webPushSubscribed ? (
                    <span className="px-2 py-0.5 rounded-full bg-[#e6f5ee] text-[#146e48] text-[10.5px] font-bold">
                      เปิดแล้ว{webPushDeviceCount > 0 ? ` · ${webPushDeviceCount} เครื่อง` : ""}
                    </span>
                  ) : webPushRequiresIOSHomeScreen ? (
                    <span className="px-2 py-0.5 rounded-full bg-[#fff3d6] text-[#9a5c00] text-[10.5px] font-bold">
                      ต้องเพิ่มลงหน้าจอโฮม
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant text-[10.5px] font-semibold">
                      ยังไม่เปิด
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-on-surface-variant mt-0.5">
                  เด้งแจ้งเตือนหน้าจอล็อก/แถบแจ้งเตือนอัตโนมัติเมื่อลูกค้าทักแชทหรือสั่งซื้อใหม่ แม้ไม่ได้เปิดแอปค้างไว้
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {webPushSubscribed && onTestWebPush && (
                  <button
                    type="button"
                    disabled={webPushBusy}
                    onClick={onTestWebPush}
                    className="h-9 px-3 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface disabled:opacity-50 cursor-pointer"
                  >
                    ทดสอบเด้งหน้าจอ
                  </button>
                )}
                {onToggleWebPush && (
                  <button
                    type="button"
                    disabled={webPushBusy}
                    onClick={onToggleWebPush}
                    className={`h-9 px-3.5 rounded-xl text-[12px] font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors ${
                      webPushSubscribed
                        ? "bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant/60"
                        : "bg-primary hover:bg-primary/90 text-on-primary shadow-2xs"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {webPushSubscribed ? "notifications_off" : "notifications_active"}
                    </span>
                    <span>
                      {webPushBusy
                        ? "กำลังตั้งค่า..."
                        : webPushSubscribed
                          ? "ปิดเครื่องนี้"
                          : "เปิดแจ้งเตือนเครื่องนี้"}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {webPushRequiresIOSHomeScreen && (
              <div className="rounded-xl bg-[#fff8e7] border border-[#f0cf85] p-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#7a4b00]">
                <p className="flex-1 min-w-[200px] leading-snug">
                  <strong>สำหรับ iPhone / iPad:</strong> กดปุ่มแชร์แล้วเลือก{" "}
                  <strong>“เพิ่มไปยังหน้าจอโฮม”</strong> จากนั้นเปิดแอปจากไอคอนหน้าจอโฮม เพื่อเปิดแจ้งเตือนเด้งหน้าจอค่ะ
                </p>
                {onOpenPwaInstallGuide && (
                  <button
                    type="button"
                    onClick={onOpenPwaInstallGuide}
                    className="h-8 px-3 rounded-lg bg-[#9a5c00] text-white font-bold text-[11.5px] flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      install_mobile
                    </span>
                    <span>ดูวิธีติดตั้ง</span>
                  </button>
                )}
              </div>
            )}

            {!webPushRequiresIOSHomeScreen && webPushPermission === "denied" && (
              <p className="text-[11.5px] text-error bg-error-container/35 border border-error/25 rounded-xl px-3 py-2">
                เบราว์เซอร์บล็อกสิทธิ์แจ้งเตือนอยู่ กรุณาไปที่ตั้งค่าเว็บ/เบราว์เซอร์แล้วอนุญาต “การแจ้งเตือน (Notifications)” แล้วกดเปิดอีกครั้ง
              </p>
            )}

            {!webPushRequiresIOSHomeScreen && !webPushSupported && (
              <p className="text-[11.5px] text-on-surface-variant bg-surface-container-low rounded-xl px-3 py-2">
                เบราว์เซอร์นี้ยังไม่รองรับ Push Notification กรุณาเปิดผ่าน Chrome / Edge / Safari (โหมดหน้าจอโฮม)
              </p>
            )}
          </div>

          <div className="py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-on-surface">
                เสียงแจ้งเตือนในแอป
              </p>
              <p className="text-[11.5px] text-on-surface-variant">
                เสียงเตือนแยกชัดเจนระหว่างออเดอร์ใหม่กับลูกค้าทักแชท
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={onTestSound}
                className="h-9 px-2.5 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface cursor-pointer"
              >
                เสียงออเดอร์
              </button>
              {onTestChatSound && (
                <button
                  type="button"
                  onClick={onTestChatSound}
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low hover:bg-surface-container border border-outline-variant/50 text-[12px] font-semibold text-on-surface cursor-pointer"
                >
                  เสียงแชท
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={soundEnabled}
                onClick={onToggleSound}
                className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer ${
                  soundEnabled ? "bg-secondary" : "bg-outline-variant"
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    soundEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-on-surface">
                เสียงเตือนออเดอร์รอจัดส่ง
              </p>
              <p className="text-[11.5px] text-on-surface-variant">
                แจ้งเตือนเมื่อมีออเดอร์แพ็คเสร็จและพร้อมจัดส่ง
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={remindReadyToShip}
              onClick={onToggleRemindReadyToShip}
              className={`relative w-12 h-7 rounded-full transition-colors shrink-0 cursor-pointer ${
                remindReadyToShip ? "bg-secondary" : "bg-outline-variant"
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  remindReadyToShip ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* 4. Security & Role */}
      <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-primary-fixed text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]">shield</span>
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-on-surface">
                ความปลอดภัย & สิทธิ์การใช้งาน
              </h2>
              <p className="text-[11.5px] text-on-surface-variant">
                โหมดปัจจุบัน:{" "}
                <strong className="text-on-surface">
                  {isOwner ? "เจ้าของร้าน" : "พนักงานหน้าร้าน"}
                </strong>
              </p>
            </div>
          </div>

          {isOwner ? (
            <button
              type="button"
              onClick={onSwitchToStaff}
              className="h-10 px-3.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-[12.5px] font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[17px]">badge</span>
              <span>สลับเป็นพนักงาน</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenOwnerLogin}
              className="h-10 px-3.5 rounded-xl bg-primary text-on-primary text-[12.5px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <span className="material-symbols-outlined text-[17px]">lock_open</span>
              <span>เข้าโหมดเจ้าของ</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {isOwner && (
            <button
              type="button"
              onClick={() => {
                setShowPinForm((v) => !v);
                setShowPasswordForm(false);
                setPinError("");
              }}
              className="h-11 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px] text-primary">
                pin
              </span>
              <span>เปลี่ยนรหัส PIN เจ้าของร้าน (4 หลัก)</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setShowPasswordForm((v) => !v);
              setShowPinForm(false);
              setPwdError("");
            }}
            className="h-11 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px] text-primary">
              key
            </span>
            <span>เปลี่ยนรหัสผ่านเข้าสู่ระบบ</span>
          </button>
        </div>

        {showPinForm && isOwner && (
          <form
            onSubmit={handleSubmitPinChange}
            className="p-3.5 rounded-xl bg-surface-container-low border border-outline-variant/50 space-y-2.5"
          >
            <p className="text-[13px] font-bold text-on-surface">
              ตั้งรหัส PIN เจ้าของร้านใหม่
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ""))}
                placeholder="PIN เดิม 4 หลัก"
                className="h-11 px-3 rounded-xl bg-surface border border-outline-variant/60 text-[14px]"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={nextPin}
                onChange={(e) => setNextPin(e.target.value.replace(/\D/g, ""))}
                placeholder="PIN ใหม่ 4 หลัก"
                className="h-11 px-3 rounded-xl bg-surface border border-outline-variant/60 text-[14px]"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
                placeholder="ยืนยัน PIN ใหม่"
                className="h-11 px-3 rounded-xl bg-surface border border-outline-variant/60 text-[14px]"
              />
            </div>
            {pinError && <p className="text-[12px] text-error font-medium">{pinError}</p>}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="h-10 px-4 rounded-xl bg-primary text-on-primary font-bold text-[13px] cursor-pointer"
              >
                บันทึกรหัส PIN
              </button>
              <button
                type="button"
                onClick={() => setShowPinForm(false)}
                className="h-10 px-4 rounded-xl bg-surface-container text-on-surface text-[13px] font-semibold cursor-pointer"
              >
                ยกเลิก
              </button>
            </div>
          </form>
        )}

        {showPasswordForm && (
          <form
            onSubmit={handleSubmitPasswordChange}
            className="p-3.5 rounded-xl bg-surface-container-low border border-outline-variant/50 space-y-2.5"
          >
            <p className="text-[13px] font-bold text-on-surface">
              เปลี่ยนรหัสผ่านบัญชี ({cloudUserEmail || "บัญชีร้าน"})
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                placeholder="รหัสผ่านเดิม"
                className="h-11 px-3 rounded-xl bg-surface border border-outline-variant/60 text-[14px]"
              />
              <input
                type="password"
                value={nextPwd}
                onChange={(e) => setNextPwd(e.target.value)}
                placeholder="รหัสผ่านใหม่ (6+ ตัว)"
                className="h-11 px-3 rounded-xl bg-surface border border-outline-variant/60 text-[14px]"
              />
              <input
                type="password"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                placeholder="ยืนยันรหัสผ่านใหม่"
                className="h-11 px-3 rounded-xl bg-surface border border-outline-variant/60 text-[14px]"
              />
            </div>
            {pwdError && <p className="text-[12px] text-error font-medium">{pwdError}</p>}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isChangingPwd}
                className="h-10 px-4 rounded-xl bg-primary text-on-primary font-bold text-[13px] cursor-pointer disabled:opacity-60"
              >
                {isChangingPwd ? "กำลังบันทึก..." : "บันทึกรหัสผ่านใหม่"}
              </button>
              <button
                type="button"
                onClick={() => setShowPasswordForm(false)}
                className="h-10 px-4 rounded-xl bg-surface-container text-on-surface text-[13px] font-semibold cursor-pointer"
              >
                ยกเลิก
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 5. Cloud Sync, Backup, Cache & Account */}
      <section className="bg-surface-container-lowest border border-outline-variant/60 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-surface-container text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[18px]">storage</span>
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-on-surface">
                ข้อมูลคลาวด์ สำรองข้อมูล & เคลียร์แคช
              </h2>
              <p className="text-[11.5px] text-on-surface-variant">
                บัญชี: {cloudUserName || cloudUserEmail || "-"} · อัปเดตล่าสุด {lastSyncedLabel}
              </p>
            </div>
          </div>
          {lastJsonBackupLabel && (
            <span className="text-[11px] text-on-surface-variant">
              สำรองล่าสุด: {lastJsonBackupLabel}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30">
            <p className="text-[11px] text-on-surface-variant">สินค้า</p>
            <p className="text-[16px] font-bold text-on-surface tabular-nums">
              {backupCounts.products.toLocaleString()}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30">
            <p className="text-[11px] text-on-surface-variant">ออเดอร์</p>
            <p className="text-[16px] font-bold text-on-surface tabular-nums">
              {backupCounts.orders.toLocaleString()}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30">
            <p className="text-[11px] text-on-surface-variant">ลูกค้า</p>
            <p className="text-[16px] font-bold text-on-surface tabular-nums">
              {backupCounts.customers.toLocaleString()}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-surface-container-low border border-outline-variant/30">
            <p className="text-[11px] text-on-surface-variant">บิลรับเข้า</p>
            <p className="text-[16px] font-bold text-on-surface tabular-nums">
              {backupCounts.stockInRecords.toLocaleString()}
            </p>
          </div>
        </div>

        <input
          ref={jsonFileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleJsonImportChange}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onRefreshCloudData}
            className="h-11 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px] text-secondary">
              cloud_download
            </span>
            <span>ดึงข้อมูลล่าสุดจากคลาวด์</span>
          </button>

          <button
            type="button"
            disabled={isSyncingCloudAll}
            onClick={onSyncAllToCloud}
            className="h-11 px-4 rounded-xl bg-primary-fixed/70 hover:bg-primary-fixed text-on-primary-fixed font-bold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <span
              className={`material-symbols-outlined text-[18px] ${
                isSyncingCloudAll ? "animate-spin" : ""
              }`}
            >
              {isSyncingCloudAll ? "progress_activity" : "cloud_upload"}
            </span>
            <span>
              {isSyncingCloudAll ? "กำลังซิงค์..." : "ซิงค์ข้อมูลทั้งหมดขึ้นคลาวด์"}
            </span>
          </button>

          <button
            type="button"
            onClick={onExportStoreBackupJson}
            className="h-11 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px] text-primary">
              download
            </span>
            <span>สำรองข้อมูลเป็นไฟล์ JSON</span>
          </button>

          {isOwner && (
            <button
              type="button"
              disabled={isImportingJson}
              onClick={() => jsonFileInputRef.current?.click()}
              className="h-11 px-4 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-[18px] text-tertiary">
                upload_file
              </span>
              <span>
                {isImportingJson ? "กำลังนำเข้า..." : "นำเข้าข้อมูลจากไฟล์ JSON"}
              </span>
            </button>
          )}

          {onCheckAndUpdateApp && (
            <button
              type="button"
              disabled={isCheckingUpdate || isUpdatingApp}
              onClick={() => void onCheckAndUpdateApp()}
              className={`h-11 px-4 rounded-xl font-bold text-[13px] flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60 ${
                updateAvailable
                  ? "bg-primary text-on-primary hover:bg-primary/90"
                  : "bg-surface-container-low hover:bg-surface-container border border-outline-variant/60 text-on-surface"
              }`}
            >
              <span
                className={`material-symbols-outlined text-[18px] ${
                  isCheckingUpdate || isUpdatingApp
                    ? "animate-spin"
                    : updateAvailable
                      ? ""
                      : "text-primary"
                }`}
              >
                {isCheckingUpdate || isUpdatingApp
                  ? "progress_activity"
                  : "refresh"}
              </span>
              <span>
                {isUpdatingApp
                  ? "กำลังอัปเดตแอพ..."
                  : isCheckingUpdate
                    ? "กำลังตรวจสอบเวอร์ชัน..."
                    : updateAvailable
                      ? "พบเวอร์ชันใหม่ · แตะเพื่ออัปเดต"
                      : "ตรวจสอบและอัปเดตแอพ"}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={isClearingCache}
            onClick={async () => {
              setIsClearingCache(true);
              try {
                await onClearCache();
              } finally {
                setIsClearingCache(false);
              }
            }}
            className="h-11 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300/80 text-amber-900 font-bold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <span
              className={`material-symbols-outlined text-[18px] ${
                isClearingCache ? "animate-spin" : ""
              }`}
            >
              {isClearingCache ? "progress_activity" : "cleaning_services"}
            </span>
            <span>{isClearingCache ? "กำลังเคลียร์แคช..." : "เคลียร์แคชแอป"}</span>
          </button>

          {isOwner && legacyBackupInfo && onRestoreLegacyDeviceCache && (
            <button
              type="button"
              disabled={isRestoringLegacy}
              onClick={async () => {
                setIsRestoringLegacy(true);
                try {
                  await onRestoreLegacyDeviceCache();
                } finally {
                  setIsRestoringLegacy(false);
                }
              }}
              className="h-11 px-4 rounded-xl bg-tertiary-container text-on-tertiary-container font-bold text-[13px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 sm:col-span-2"
            >
              <span className="material-symbols-outlined text-[18px]">
                restore
              </span>
              <span>
                {isRestoringLegacy
                  ? "กำลังกู้คืนข้อมูลเก่า..."
                  : `กู้คืนข้อมูลเดิมจากเครื่องนี้ (${legacyBackupInfo.productsCount.toLocaleString()} รายการ)`}
              </span>
            </button>
          )}

          {!isStandalone && (
            <button
              type="button"
              onClick={onInstallApp}
              className="h-11 px-4 rounded-xl bg-secondary-container hover:bg-secondary hover:text-on-secondary text-on-secondary-container font-bold text-[13px] flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]">
                install_mobile
              </span>
              <span>ติดตั้งแอปลงหน้าจอโฮม</span>
            </button>
          )}
        </div>

        <div className="pt-2 border-t border-outline-variant/40">
          <button
            type="button"
            onClick={onDisconnectCloud}
            className="w-full h-11 px-4 rounded-xl bg-error-container/60 hover:bg-error hover:text-on-error text-error font-bold text-[13.5px] flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <span className="material-symbols-outlined text-[18px]">logout</span>
            <span>ออกจากระบบ</span>
          </button>
        </div>
      </section>
    </div>
  );
}
