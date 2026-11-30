import { FormEvent, KeyboardEvent, ReactNode, useEffect, useRef, useState } from "react";
import { RoleMode, TabId } from "../types";

export const ONBOARDING_STORAGE_KEY = "denewstock_onboarding_seen_v1";

export type HelpModalTab = "guide" | "qa";

export interface OnboardingHelpModalProps {
  open: boolean;
  initialTab?: HelpModalTab;
  isFirstVisit?: boolean;
  role: RoleMode;
  ownerName: string;
  storeContext: string;
  onClose: () => void;
  onCompleteOnboarding: () => void;
  onNavigateTab: (tab: TabId) => void;
  onOpenStockIn: (mode?: "single" | "quick_paste" | "scan") => void;
  onOpenShareShopLink: () => void;
  onOpenOwnerPin: () => void;
}

interface GuideStep {
  number: string;
  title: string;
  subtitle: string;
  icon: string;
  highlights: { title: string; desc: string }[];
  tip: string;
  actionLabel?: string;
  actionKind?: "stock_in" | "quick_paste" | "share_shop" | "orders" | "inventory" | "owner_auth";
}

interface QuickFaqItem {
  id: string;
  question: string;
  shortLabel: string;
  icon: string;
  steps: string[];
  actionLabel?: string;
  actionKind?: "stock_in" | "quick_paste" | "share_shop" | "orders" | "inventory" | "owner_auth";
}

interface QaMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  sourceLabel?: string;
  actionLabel?: string;
  actionKind?: QuickFaqItem["actionKind"];
  timestamp: string;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-on-surface">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-surface-container text-[12px] font-mono text-primary"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function FormattedAnswer({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed break-words">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={index} className="h-1" />;

        const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={index} className="flex items-start gap-2 pl-0.5">
              <span className="mt-2 w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
              <span className="flex-1">{renderInlineMarkdown(bulletMatch[1])}</span>
            </div>
          );
        }

        const numberedMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
        if (numberedMatch) {
          return (
            <div key={index} className="flex items-start gap-2 pl-0.5">
              <span className="font-semibold text-primary tabular-nums shrink-0">
                {numberedMatch[1]}
              </span>
              <span className="flex-1">{renderInlineMarkdown(numberedMatch[2])}</span>
            </div>
          );
        }

        const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
        if (headingMatch) {
          return (
            <p key={index} className="font-bold text-on-surface pt-1">
              {renderInlineMarkdown(headingMatch[1])}
            </p>
          );
        }

        return <p key={index}>{renderInlineMarkdown(trimmed)}</p>;
      })}
    </div>
  );
}

const GUIDE_STEPS: GuideStep[] = [
  {
    number: "01",
    title: "รู้จักหน้าหลักของแอพภายใน 10 วินาที",
    subtitle: "ทุกงานของร้านรวมอยู่ในแถบเมนูหลักด้านบน (มือถืออยู่ด้านล่าง)",
    icon: "dashboard",
    highlights: [
      {
        title: "แดชบอร์ด",
        desc: "ดูยอดรวม สินค้าใกล้หมด ออเดอร์ค้าง และปุ่มทางลัดที่ใช้บ่อยในหน้าเดียว",
      },
      {
        title: "คลังสินค้า",
        desc: "เช็กยอดคงเหลือ กรองสินค้าใกล้หมด/หมดสต็อก เพิ่มของเข้าคลัง และแก้ไขสีหรือรูปสินค้า",
      },
      {
        title: "ออเดอร์ & ลูกค้า",
        desc: "รับออเดอร์ แพ็คของ ส่งของ สร้าง QR พร้อมเพย์ พิมพ์ใบปะหน้า และแชร์ลิงก์ให้ลูกค้าดูสถานะ",
      },
      {
        title: "บัญชี & เจ้าของร้าน",
        desc: "สำหรับเจ้าของร้าน: ดูรายรับ-รายจ่าย ต้นทุน อนุมัติคำขอแก้สต็อก และตั้งค่าแจ้งเตือน LINE OA",
      },
    ],
    tip: "ไม่ต้องจำทั้งหมดตอนนี้ — กดปุ่ม ? ด้านบนขวาเมื่อไหร่ก็ได้เพื่อกลับมาดูคู่มือหรือพิมพ์ถามวิธีทำ",
  },
  {
    number: "02",
    title: "เพิ่มสต็อกสินค้าได้ไว แค่รหัส + ประเภท + จำนวน",
    subtitle: "ไม่ต้องใส่สี ชื่อสินค้า หรือราคาในตอนรับของก็ได้ ค่อยมาเพิ่มสีทีหลัง",
    icon: "move_to_inbox",
    highlights: [
      {
        title: "กรอกทีละรายการ",
        desc: "กดปุ่ม 'รับเข้าสต็อก' แล้วกรอกแค่ ชื่อผู้เพิ่ม · รหัสสินค้า (SKU) · ประเภท · จำนวน ก็บันทึกเข้าคลังได้ทันที",
      },
      {
        title: "วางรายการสินค้าด่วน",
        desc: "พิมพ์หรือก๊อปข้อความหลายรุ่นมาวางทีเดียว เช่น `เป้สีหวาน, 3085, 10, 200` (หรือต่อท้ายด้วยทุน) ไม่ต้องกรอกสี ระบบนำเข้าคลังให้อัตโนมัติ",
      },
      {
        title: "สแกนบิลด้วยกล้อง AI",
        desc: "ถ่ายรูปบิลรับของให้ระบบช่วยอ่านรหัสและจำนวนลงฟอร์มให้เอง ลดเวลาพิมพ์มือ",
      },
      {
        title: "เพิ่มสีและรูปสินค้าทีหลัง",
        desc: "เข้าไปที่ 'คลังสินค้า' แล้วแตะที่ตัวสินค้า เลื่อนลงมาที่หัวข้อ 'สีสินค้า' เพื่อเลือกสี/แนบรูปแยกตามสีได้ตลอด",
      },
    ],
    tip: "ใช้ปุ่ม 'ตัวกรองด่วน' ด้านบนหน้าคลังสินค้า เพื่อสลับดูสินค้าทั้งหมด / ใกล้หมด / หมดสต็อกได้ในคลิกเดียว",
    actionLabel: "ลองเปิดหน้าเพิ่มสต็อก",
    actionKind: "stock_in",
  },
  {
    number: "03",
    title: "ส่งลิงก์ให้ลูกค้ากดสั่งเอง (สั่งซื้อสินค้าร้านจง)",
    subtitle: "ลูกค้าเห็นเฉพาะสินค้าในคลัง ไม่เห็นต้นทุน บัญชี หรือข้อมูลหลังร้าน",
    icon: "storefront",
    highlights: [
      {
        title: "หยิบลิงก์ได้จาก 3 จุด",
        desc: "กดปุ่ม 'ลิงก์สั่งซื้อลูกค้า' ที่หน้าคลังสินค้า หน้าออเดอร์ หรือหน้าแดชบอร์ด",
      },
      {
        title: "ส่งเข้าแชท LINE / Facebook",
        desc: "กดคัดลอกลิงก์หรือกดปุ่มแชร์ ชื่อพรีวิวจะขึ้นว่า 'สั่งซื้อสินค้าร้านจง' ให้ลูกค้ากดเลือกสินค้าและสีเองได้ทันที",
      },
      {
        title: "ออเดอร์เด้งเข้าอัตโนมัติ",
        desc: "เมื่อลูกค้ากดยืนยันสั่งซื้อ ออเดอร์จะวิ่งเข้าหน้า 'ออเดอร์' พร้อมเสียงเตือนและแจ้งเตือนไปที่ LINE OA",
      },
    ],
    tip: "ถ้าต้องการปิดรับออเดอร์ชั่วคราว สามารถกดสวิตช์เปิด-ปิดหน้าร้านออนไลน์ได้ในหน้าต่างลิงก์สั่งซื้อลูกค้า",
    actionLabel: "เปิดลิงก์สั่งซื้อลูกค้า",
    actionKind: "share_shop",
  },
  {
    number: "04",
    title: "จัดการออเดอร์ แพ็คของ และแชร์สถานะ",
    subtitle: "ไล่สถานะตามลำดับชัดเจน ไม่ตกหล่นแม้ใช้งานหลายคนพร้อมกัน",
    icon: "local_shipping",
    highlights: [
      {
        title: "4 ขั้นตอนออเดอร์",
        desc: "รอดำเนินการ (เช็กของทีละรายการ) → แพ็คเสร็จแล้ว → รอจัดส่ง → จัดส่งแล้ว (แนบรูปหลักฐานส่งได้)",
      },
      {
        title: "QR พร้อมเพย์ & พิมพ์ใบปะหน้า",
        desc: "ในการ์ดออเดอร์มีปุ่มสร้าง QR ยอดโอนตรงตามบิล และปุ่มพิมพ์ใบปะหน้าพัสดุให้พร้อมใช้งาน",
      },
      {
        title: "แชร์ออเดอร์พร้อมชื่อลูกค้า",
        desc: "กดปุ่มแชร์ในการ์ดออเดอร์เพื่อส่งลิงก์ให้ลูกค้าเช็กสถานะ โดยลิงก์ที่แชร์จะแสดงชื่อของลูกค้าชัดเจน",
      },
    ],
    tip: "ทุกเครื่องที่เปิดแอพพร้อมกันจะอัปเดตสถานะออเดอร์และสต็อกแบบเรียลไทม์",
    actionLabel: "ไปที่หน้าออเดอร์",
    actionKind: "orders",
  },
  {
    number: "05",
    title: "โหมดพนักงาน vs เจ้าของร้าน และช่องถามวิธีใช้",
    subtitle: "แบ่งสิทธิ์ชัดเจน ปลอดภัยต่อข้อมูลต้นทุน และมีช่องถามตอบแทนการสอน",
    icon: "help",
    highlights: [
      {
        title: "โหมดพนักงาน",
        desc: "รับเข้าสต็อก แพ็คของ สร้างออเดอร์ และเพิ่มสี/รูปสินค้าได้ โดยซ่อนต้นทุนและกำไร หากแก้ยอดสต็อกต้องส่งคำขออนุมัติ",
      },
      {
        title: "โหมดเจ้าของร้าน",
        desc: "ปลดล็อกด้วยรหัส PIN ที่มุมขวาบน เพื่อดูหน้าบัญชี ต้นทุน อนุมัติคำขอแก้สต็อก และตั้งค่าแจ้งเตือน LINE OA",
      },
      {
        title: "ลืมขั้นตอนไหน? ถามในแอพได้เลย",
        desc: "กดปุ่มเครื่องหมาย ? มุมขวาบน แล้วสลับไปแท็บ 'ถามวิธีใช้งาน (Q&A)' พิมพ์ถามได้เลยว่าต้องกดตรงไหน",
      },
    ],
    tip: "ถ้ามีพนักงานใหม่เข้ามาใช้งาน แค่ให้เขากดปุ่ม ? ด้านบนขวา ก็เรียนรู้และถามวิธีใช้เองได้ทันที",
  },
];

const QUICK_FAQS: QuickFaqItem[] = [
  {
    id: "stock-in-simple",
    shortLabel: "เพิ่มสต็อกแบบไม่ใส่สี",
    question: "เพิ่มสต็อกสินค้ายังไง โดยกรอกแค่รหัส ประเภท จำนวน ไม่ต้องใส่สี?",
    icon: "add_box",
    steps: [
      "ไปที่หน้า **คลังสินค้า** หรือ **แดชบอร์ด** แล้วกดปุ่ม **รับเข้าสต็อก**",
      "กรอก **ชื่อผู้เพิ่มสินค้า** ด้านบน",
      "กรอกแค่ 3 ช่องหลัก: **รหัสสินค้า (SKU)**, **ประเภท/หมวดหมู่**, และ **จำนวนที่รับเข้า** (ช่องสี ชื่อสินค้า และราคาขายเว้นว่างไว้ได้เลย)",
      "กดปุ่ม **บันทึกรับเข้าสต็อก** ระบบจะสร้างสินค้าหรือบวกยอดสต็อกให้ทันที",
      "หากมีหลายรุ่น ให้สลับไปแท็บ **วางรายการสินค้าด่วน** แล้วพิมพ์บรรทัดละรุ่น: `ประเภท, รหัสสินค้า, จำนวน, ราคาขาย` (ใส่ทุนต่อท้ายหรือไม่ใส่ก็ได้) เช่น `เป้สีหวาน, 3085, 10, 200`",
    ],
    actionLabel: "เปิดหน้าเพิ่มสต็อกเลย",
    actionKind: "stock_in",
  },
  {
    id: "add-color-later",
    shortLabel: "เพิ่มสีและรูปสินค้าทีหลัง",
    question: "ถ้าเพิ่มสต็อกไปก่อนแล้ว อยากมาใส่สีหรือเพิ่มรูปสินค้าทีหลังต้องทำยังไง?",
    icon: "palette",
    steps: [
      "ไปที่เมนู **คลังสินค้า** แล้วค้นหารหัสสินค้า (SKU) ที่ต้องการ",
      "แตะที่การ์ดสินค้านั้นเพื่อเปิดหน้าต่าง **แก้ไขสินค้า**",
      "เลื่อนลงมาที่ส่วน **สีสินค้า & รูปภาพแยกตามสี**",
      "กดเลือกจากสีด่วน หรือพิมพ์ชื่อสีใหม่แล้วกด **+ เพิ่มสี** จากนั้นกดถ่ายรูปหรือเลือกรูปประจำสีได้ทันที",
      "กดปุ่ม **บันทึก** (พนักงานสามารถเพิ่มสีและรูปสินค้าได้โดยไม่ต้องรอเจ้าของร้านอนุมัติ)",
    ],
    actionLabel: "ไปที่คลังสินค้า",
    actionKind: "inventory",
  },
  {
    id: "customer-shop-link",
    shortLabel: "หาลิงก์ให้ลูกค้าสั่งซื้อ",
    question: "ลิงก์สำหรับส่งให้ลูกค้ากดสั่งซื้อเองอยู่ตรงไหน?",
    icon: "storefront",
    steps: [
      "ไปที่หน้า **คลังสินค้า**, **ออเดอร์**, หรือ **แดชบอร์ด**",
      "กดปุ่ม **ลิงก์สั่งซื้อลูกค้า**",
      "กด **คัดลอกลิงก์** หรือ **แชร์ลิงก์** ส่งให้ลูกค้าทาง LINE / แชท (ตอนแชร์จะขึ้นชื่อว่า **สั่งซื้อสินค้าร้านจง**)",
      "ลูกค้าจะเห็นเฉพาะรายการสินค้าในคลัง ไม่เห็นต้นทุนหรือข้อมูลอื่นของร้าน และพอลูกค้าสั่งเข้ามา ออเดอร์จะเด้งเข้าหน้า **ออเดอร์** ทันที",
    ],
    actionLabel: "เปิดลิงก์สั่งซื้อลูกค้า",
    actionKind: "share_shop",
  },
  {
    id: "order-pack-ship",
    shortLabel: "วิธีแพ็คของและส่งออเดอร์",
    question: "เวลามีออเดอร์เข้ามา ต้องกดแพ็คของและจัดส่งยังไง?",
    icon: "local_shipping",
    steps: [
      "ไปที่เมนู **ออเดอร์** แท็บ **รอดำเนินการ**",
      "ติ๊กเช็กสินค้าแต่ละรายการที่หยิบครบแล้ว แล้วกด **ยืนยันแพ็คเสร็จ**",
      "ออเดอร์จะย้ายไปแท็บ **รอจัดส่ง** สามารถกด **QR พร้อมเพย์**, **พิมพ์ใบปะหน้า**, หรือ **แชร์สถานะออเดอร์** ส่งให้ลูกค้าได้",
      "เมื่อส่งพัสดุแล้ว กด **ยืนยันจัดส่ง** (แนบรูปหลักฐานการส่งได้) ออเดอร์จะย้ายไปเก็บในแท็บ **จัดส่งแล้ว**",
    ],
    actionLabel: "ไปที่หน้าออเดอร์",
    actionKind: "orders",
  },
  {
    id: "quick-paste-scan",
    shortLabel: "วางรายการด่วน / สแกนบิล AI",
    question: "วิธีวางรายการสินค้าทีละเยอะๆ หรือถ่ายรูปบิลให้ AI อ่านทำยังไง?",
    icon: "document_scanner",
    steps: [
      "กดปุ่ม **รับเข้าสต็อก** ในหน้าคลังสินค้า",
      "**แบบวางข้อความด่วน**: สลับไปแท็บ **วางรายการสินค้าด่วน** แล้วพิมพ์หรือวางรายการรูปแบบ `ประเภท, รหัสสินค้า, จำนวน, ราคาขาย` (ต่อท้ายด้วยทุนหรือไม่ใส่ก็ได้ ไม่ต้องกรอกสี) เช่น `เป้สีหวาน, 3085, 10, 200, 85` แล้วกดยืนยันนำเข้าทั้งหมด",
      "**แบบสแกนบิล AI**: กดปุ่ม **เปิดกล้องสแกนบิล** หรือ **เลือกรูปบิลให้ AI อ่าน** ด้านบนสุด ระบบจะดึงรายการ รหัส และจำนวนมาใส่ตารางให้อัตโนมัติ",
    ],
    actionLabel: "เปิดวางรายการด่วน",
    actionKind: "quick_paste",
  },
  {
    id: "line-oa-notify",
    shortLabel: "ตั้งค่าแจ้งเตือน LINE OA",
    question: "อยากตั้งค่าให้แจ้งเตือนไปที่ LINE OA ทุกครั้งที่มีออเดอร์ใหม่ต้องทำตรงไหน?",
    icon: "notifications_active",
    steps: [
      "เข้าสู่ **โหมดเจ้าของร้าน** (กดไอคอนกุญแจมุมขวาบนและใส่รหัส PIN หากอยู่ในโหมดพนักงาน)",
      "ไปที่เมนู **เจ้าของร้าน** (แท็บขวาสุด)",
      "เลื่อนหาหัวข้อ **ตั้งค่าแจ้งเตือน LINE OA**",
      "ใส่ Channel Access Token และ LINE Group/User ID แล้วกดบันทึกและทดสอบส่งข้อความ เมื่อเปิดใช้งาน ทุกออเดอร์ใหม่จะส่งแจ้งเตือนไปที่ LINE OA อัตโนมัติ",
    ],
    actionLabel: "ไปหน้าตั้งค่าเจ้าของร้าน",
    actionKind: "owner_auth",
  },
  {
    id: "staff-vs-owner",
    shortLabel: "สลับโหมดพนักงาน / เจ้าของร้าน",
    question: "สลับระหว่างโหมดพนักงานกับโหมดเจ้าของร้านยังไง และต่างกันยังไง?",
    icon: "badge",
    steps: [
      "มองที่แถบด้านบนขวา จะมีปุ่มสลับโหมด (รูปบัตรพนักงาน หรือรูปกุญแจ)",
      "**โหมดพนักงาน**: ใช้ขาย รับสต็อก แพ็คของ และแก้ไขรายละเอียด/สีสินค้าได้ แต่จะซ่อนต้นทุน กำไร และหน้าบัญชี หากพนักงานต้องการแก้ตัวเลขสต็อกเดิมต้องส่งคำขออนุมัติ",
      "**โหมดเจ้าของร้าน**: กดปุ่มรูปกุญแจแล้วใส่รหัส PIN เพื่อเปิดดูบัญชี ต้นทุน อนุมัติคำขอสต็อก และตั้งค่าร้านค้าทั้งหมด",
    ],
    actionLabel: "ไปหน้าโหมดเจ้าของร้าน",
    actionKind: "owner_auth",
  },
  {
    id: "filter-low-stock",
    shortLabel: "เช็กสินค้าใกล้หมด / หมดสต็อก",
    question: "ดูเฉพาะสินค้าที่ใกล้หมดหรือหมดสต็อกทำยังไง?",
    icon: "filter_list",
    steps: [
      "ไปที่เมนู **คลังสินค้า**",
      "กดปุ่ม **ตัวกรองด่วน** ด้านบน เพื่อสลับมุมมองระหว่าง **สินค้าทั้งหมด → สินค้าใกล้หมด → สินค้าหมดสต็อก**",
      "ระบบจะจำตัวกรองล่าสุดไว้ให้ และสามารถกดที่รูปกระดิ่งด้านบนขวาเพื่อดูรายชื่อสินค้าใกล้หมดแบบด่วนได้เช่นกัน",
    ],
    actionLabel: "ไปที่คลังสินค้า",
    actionKind: "inventory",
  },
];

export function OnboardingHelpModal({
  open,
  initialTab = "guide",
  isFirstVisit = false,
  role,
  ownerName,
  storeContext,
  onClose,
  onCompleteOnboarding,
  onNavigateTab,
  onOpenStockIn,
  onOpenShareShopLink,
  onOpenOwnerPin,
}: OnboardingHelpModalProps) {
  const [activeTab, setActiveTab] = useState<HelpModalTab>(initialTab);
  const [stepIndex, setStepIndex] = useState(0);
  const [qaMessages, setQaMessages] = useState<QaMessage[]>([]);
  const [qaInput, setQaInput] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      if (initialTab === "guide") {
        setStepIndex(0);
      }
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (open && activeTab === "qa") {
      threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [open, activeTab, qaMessages.length, isAsking]);

  if (!open) return null;

  const currentStep = GUIDE_STEPS[stepIndex];
  const isLastStep = stepIndex === GUIDE_STEPS.length - 1;

  const triggerShortcutAction = (kind?: QuickFaqItem["actionKind"]) => {
    if (!kind) return;
    if (isFirstVisit) {
      onCompleteOnboarding();
    } else {
      onClose();
    }
    switch (kind) {
      case "stock_in":
        onOpenStockIn("single");
        break;
      case "quick_paste":
        onOpenStockIn("quick_paste");
        break;
      case "share_shop":
        onOpenShareShopLink();
        break;
      case "orders":
        onNavigateTab("orders");
        break;
      case "inventory":
        onNavigateTab("inventory");
        break;
      case "owner_auth":
        if (role === "staff") {
          onOpenOwnerPin();
        } else {
          onNavigateTab("owner-auth");
        }
        break;
    }
  };

  const handleFinish = () => {
    onCompleteOnboarding();
  };

  const handleDismiss = () => {
    if (isFirstVisit) {
      onCompleteOnboarding();
    } else {
      onClose();
    }
  };

  const handleTapQuickFaq = (faq: QuickFaqItem) => {
    const nowLabel = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    });
    const formattedSteps = faq.steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
    setQaError(null);
    setLastFailedQuestion(null);
    setQaMessages((prev) => [
      ...prev,
      {
        id: `u-faq-${Date.now()}`,
        role: "user",
        text: faq.question,
        timestamp: nowLabel,
      },
      {
        id: `a-faq-${Date.now() + 1}`,
        role: "assistant",
        text: formattedSteps,
        sourceLabel: "คู่มือในระบบ",
        actionLabel: faq.actionLabel,
        actionKind: faq.actionKind,
        timestamp: nowLabel,
      },
    ]);
  };

  const handleAskQuestion = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || isAsking) return;

    const nowLabel = new Date().toLocaleTimeString("th-TH", {
      hour: "2-digit",
      minute: "2-digit",
    });

    const userMsg: QaMessage = {
      id: `u-ai-${Date.now()}`,
      role: "user",
      text: question,
      timestamp: nowLabel,
    };

    const conversationForApi = [
      ...qaMessages.slice(-8).map((m) => ({
        role: m.role === "user" ? ("user" as const) : ("model" as const),
        text: m.text,
      })),
      { role: "user" as const, text: question },
    ];

    setQaMessages((prev) => [...prev, userMsg]);
    setQaInput("");
    setQaError(null);
    setLastFailedQuestion(null);
    setIsAsking(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: conversationForApi,
          useSearch: false,
          fastMode: false,
          mode: "help",
          storeContext,
          roleMode: role,
        }),
      });

      const data = (await response.json()) as {
        reply?: string;
        error?: string;
      };

      if (!response.ok || !data.reply) {
        throw new Error(
          data.error || "ไม่สามารถเชื่อมต่อระบบตอบคำถามได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง"
        );
      }

      setQaMessages((prev) => [
        ...prev,
        {
          id: `a-ai-${Date.now()}`,
          role: "assistant",
          text: data.reply || "",
          sourceLabel: "ผู้ช่วยตอบวิธีใช้งาน",
          timestamp: new Date().toLocaleTimeString("th-TH", {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
      ]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "เกิดข้อผิดพลาดในการเชื่อมต่อระบบตอบคำถาม";
      setQaError(msg);
      setLastFailedQuestion(question);
      setQaMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
    } finally {
      setIsAsking(false);
    }
  };

  const handleSubmitQa = (e: FormEvent) => {
    e.preventDefault();
    void handleAskQuestion(qaInput);
  };

  const handleQaKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleAskQuestion(qaInput);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-on-surface/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="คู่มือการใช้งานและสอบถามวิธีใช้แอพ"
        className="w-full sm:max-w-2xl bg-surface-container-lowest rounded-t-3xl sm:rounded-2xl shadow-2xl border border-outline-variant/50 max-h-[92dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-outline-variant/35 bg-surface-container-low/60 flex flex-col gap-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11.5px] font-medium text-on-surface-variant">
                {isFirstVisit
                  ? `ยินดีต้อนรับเข้าสู่ DénewStock · ${role === "owner" ? `เจ้าของร้าน (${ownerName})` : "โหมดพนักงาน"}`
                  : `คู่มือใช้งานและช่วยเหลือ · DénewStock`}
              </p>
              <h2 className="text-[18px] font-bold text-on-surface leading-snug mt-0.5">
                {activeTab === "guide"
                  ? "วิธีใช้งานแอพแบบเข้าใจง่าย"
                  : "สอบถามวิธีใช้งาน (ต้องทำยังไง?)"}
              </h2>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="ปิดหน้าต่างคู่มือ"
              className="w-10 h-10 rounded-xl bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant shrink-0 cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>

          {/* 2-Tab Segmented Switcher */}
          <div
            role="tablist"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-surface-container"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "guide"}
              onClick={() => setActiveTab("guide")}
              className={`min-h-[42px] px-3 rounded-lg text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === "guide"
                  ? "bg-surface-container-lowest text-primary shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                menu_book
              </span>
              <span>คู่มือเริ่มต้น (5 ขั้น)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "qa"}
              onClick={() => {
                setActiveTab("qa");
                window.setTimeout(() => inputRef.current?.focus(), 120);
              }}
              className={`min-h-[42px] px-3 rounded-lg text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === "qa"
                  ? "bg-surface-container-lowest text-primary shadow-sm"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">
                contact_support
              </span>
              <span>ถามวิธีทำ (Q&A)</span>
            </button>
          </div>
        </div>

        {/* Body */}
        {activeTab === "guide" ? (
          <>
            <div className="p-5 overflow-y-auto flex-1 flex flex-col gap-4">
              {/* Step Indicator & Progress Bar */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-primary tabular-nums">
                    ขั้นตอนที่ {stepIndex + 1} จาก {GUIDE_STEPS.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {GUIDE_STEPS.map((st, idx) => (
                      <button
                        key={st.number}
                        type="button"
                        onClick={() => setStepIndex(idx)}
                        aria-label={`ไปยังขั้นตอนที่ ${idx + 1}`}
                        className={`h-2 rounded-full transition-all cursor-pointer ${
                          idx === stepIndex
                            ? "w-7 bg-primary"
                            : idx < stepIndex
                              ? "w-2.5 bg-primary/45"
                              : "w-2.5 bg-outline-variant/50 hover:bg-outline-variant"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Active Step Card */}
              <div className="flex flex-col gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-primary-fixed text-on-primary-fixed flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[24px]">
                      {currentStep.icon}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[16.5px] font-bold text-on-surface leading-snug">
                      {currentStep.number}. {currentStep.title}
                    </h3>
                    <p className="text-[13px] text-on-surface-variant mt-0.5 leading-relaxed">
                      {currentStep.subtitle}
                    </p>
                  </div>
                </div>

                {/* Highlights list (clean hairline rows, no card-in-card clutter) */}
                <div className="rounded-xl border border-outline-variant/45 bg-surface-container-low/50 divide-y divide-outline-variant/30">
                  {currentStep.highlights.map((item, idx) => (
                    <div
                      key={idx}
                      className="px-4 py-3 flex items-start gap-3"
                    >
                      <span className="w-6 h-6 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-primary text-[11.5px] font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13.5px] font-semibold text-on-surface">
                          {item.title}
                        </p>
                        <p className="text-[12.5px] text-on-surface-variant mt-0.5 leading-relaxed">
                          {renderInlineMarkdown(item.desc)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Practical Tip + Direct Try-It Button */}
                <div className="rounded-xl bg-secondary-container/45 border border-secondary/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-[12.5px] text-on-secondary-container leading-relaxed">
                    <span className="font-bold">เคล็ดลับ:</span> {currentStep.tip}
                  </p>
                  {currentStep.actionLabel && currentStep.actionKind && (
                    <button
                      type="button"
                      onClick={() => triggerShortcutAction(currentStep.actionKind)}
                      className="h-10 px-3.5 rounded-xl bg-surface-container-lowest border border-secondary/45 text-on-surface hover:border-primary hover:text-primary text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <span>{currentStep.actionLabel}</span>
                      <span className="material-symbols-outlined text-[16px]">
                        arrow_forward
                      </span>
                    </button>
                  )}
                </div>

                {/* Direct Jump to Q&A */}
                <div className="flex items-center justify-between gap-2 pt-1 text-[12.5px]">
                  <span className="text-on-surface-variant">
                    สงสัยขั้นตอนอื่นเพิ่มเติม?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("qa");
                      window.setTimeout(() => inputRef.current?.focus(), 120);
                    }}
                    className="font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <span>ไปที่ช่องถามวิธีใช้งาน</span>
                    <span className="material-symbols-outlined text-[15px]">
                      arrow_forward
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Footer Navigation */}
            <div className="px-5 py-3.5 border-t border-outline-variant/35 bg-surface-container-low/40 flex items-center justify-between gap-2 shrink-0 pb-safe">
              <div>
                {stepIndex > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
                    className="h-11 px-4 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[17px]">
                      arrow_back
                    </span>
                    <span>ย้อนกลับ</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleFinish}
                    className="h-11 px-3.5 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container text-[13px] font-medium cursor-pointer whitespace-nowrap"
                  >
                    {isFirstVisit ? "ข้ามไปใช้งานเลย" : "ปิดหน้าต่าง"}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isLastStep ? (
                  <button
                    type="button"
                    onClick={handleFinish}
                    className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-bold inline-flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <span className="material-symbols-outlined text-[18px]">
                      check_circle
                    </span>
                    <span>เริ่มใช้งานแอพเลย</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setStepIndex((prev) =>
                        Math.min(GUIDE_STEPS.length - 1, prev + 1)
                      )
                    }
                    className="h-11 px-5 rounded-xl bg-primary hover:bg-primary-dim text-on-primary text-[13.5px] font-bold inline-flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                  >
                    <span>ถัดไป</span>
                    <span className="material-symbols-outlined text-[18px]">
                      arrow_forward
                    </span>
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          /* --- TAB 2: INTERACTIVE Q&A ("ต้องทำยังไง?") --- */
          <>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4 bg-surface/50">
              {/* Instant Topic Picker */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-bold text-on-surface-variant">
                    หัวข้อที่คนถามบ่อย (กดดูวิธีทำทันที)
                  </p>
                  {qaMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setQaMessages([]);
                        setQaError(null);
                        setLastFailedQuestion(null);
                      }}
                      className="text-[11.5px] font-semibold text-on-surface-variant hover:text-error cursor-pointer"
                    >
                      ล้างแชท
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {QUICK_FAQS.map((faq) => (
                    <button
                      key={faq.id}
                      type="button"
                      onClick={() => handleTapQuickFaq(faq)}
                      className="text-left min-h-[44px] px-3 py-2.5 rounded-xl bg-surface-container-lowest hover:bg-primary-fixed/35 border border-outline-variant/50 hover:border-primary/45 transition-colors flex items-center gap-2.5 cursor-pointer group"
                    >
                      <span className="w-8 h-8 rounded-lg bg-surface-container text-primary group-hover:bg-primary group-hover:text-on-primary flex items-center justify-center shrink-0 transition-colors">
                        <span className="material-symbols-outlined text-[17px]">
                          {faq.icon}
                        </span>
                      </span>
                      <span className="text-[12.5px] font-semibold text-on-surface flex-1 leading-snug">
                        {faq.shortLabel}
                      </span>
                      <span className="material-symbols-outlined text-[16px] text-on-surface-variant group-hover:text-primary shrink-0">
                        chevron_right
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Q&A Thread */}
              {qaMessages.length === 0 ? (
                <div className="rounded-xl border border-outline-variant/45 bg-surface-container-lowest px-4 py-4 text-center">
                  <p className="text-[13.5px] font-semibold text-on-surface">
                    ไม่รู้ว่าต้องกดตรงไหน? พิมพ์ถามด้านล่างได้เลย
                  </p>
                  <p className="text-[12px] text-on-surface-variant mt-1 leading-relaxed">
                    เช่น &ldquo;เพิ่มสีสินค้าทีหลังยังไง&rdquo;, &ldquo;แชร์ลิงก์ให้ลูกค้าสั่งเองตรงไหน&rdquo;, หรือ &ldquo;แก้สต็อกไม่ได้ต้องทำยังไง&rdquo;
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3 pt-1">
                  {qaMessages.map((msg) => {
                    const isUser = msg.role === "user";
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[92%] px-3.5 py-2.5 ${
                            isUser
                              ? "bg-primary text-on-primary rounded-2xl rounded-br-sm"
                              : "bg-surface-container-lowest text-on-surface border border-outline-variant/55 rounded-2xl rounded-bl-sm"
                          }`}
                        >
                          {isUser ? (
                            <p className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
                              {msg.text}
                            </p>
                          ) : (
                            <>
                              <FormattedAnswer text={msg.text} />
                              {msg.actionLabel && msg.actionKind && (
                                <div className="mt-3 pt-2.5 border-t border-outline-variant/30">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerShortcutAction(msg.actionKind)
                                    }
                                    className="h-9 px-3 rounded-lg bg-primary-fixed hover:bg-primary-fixed-dim text-on-primary-fixed text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                  >
                                    <span>{msg.actionLabel}</span>
                                    <span className="material-symbols-outlined text-[15px]">
                                      arrow_forward
                                    </span>
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                        <span className="mt-1 px-1 text-[10.5px] text-on-surface-variant tabular-nums">
                          {msg.timestamp}
                          {!isUser && msg.sourceLabel ? ` · ${msg.sourceLabel}` : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Loading State */}
              {isAsking && (
                <div className="flex items-start">
                  <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-surface-container-lowest border border-outline-variant/55 flex items-center gap-2">
                    <span className="material-symbols-outlined text-[17px] text-primary animate-spin">
                      progress_activity
                    </span>
                    <span className="text-[12.5px] text-on-surface-variant font-medium">
                      กำลังหาคำตอบวิธีใช้งานให้...
                    </span>
                  </div>
                </div>
              )}

              {/* Error State */}
              {qaError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-error-container text-on-error-container border border-error/25 flex items-start justify-between gap-2"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
                      error
                    </span>
                    <p className="text-[12px] leading-snug break-words">
                      {qaError}
                    </p>
                  </div>
                  {lastFailedQuestion && (
                    <button
                      type="button"
                      onClick={() => void handleAskQuestion(lastFailedQuestion)}
                      className="px-2.5 py-1.5 rounded-lg bg-error text-on-error text-[11px] font-semibold shrink-0 cursor-pointer"
                    >
                      ลองใหม่
                    </button>
                  )}
                </div>
              )}

              <div ref={threadEndRef} />
            </div>

            {/* Free-text Question Form */}
            <form
              onSubmit={handleSubmitQa}
              className="p-3.5 bg-surface-container-lowest border-t border-outline-variant/45 shrink-0 pb-safe"
            >
              <div className="flex items-center gap-2 bg-surface-container-low border border-outline-variant/75 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 rounded-xl p-1.5 transition-all">
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={500}
                  value={qaInput}
                  onChange={(e) => setQaInput(e.target.value)}
                  onKeyDown={handleQaKeyDown}
                  disabled={isAsking}
                  placeholder="พิมพ์ถามวิธีใช้งาน เช่น เพิ่มสีทีหลังตรงไหน?"
                  className="flex-1 min-w-0 h-9 px-2.5 bg-transparent text-[13.5px] text-on-surface placeholder:text-on-surface-variant/75 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isAsking || !qaInput.trim()}
                  aria-label="ส่งคำถาม"
                  className="h-9 px-3.5 rounded-lg bg-primary text-on-primary disabled:opacity-40 hover:brightness-105 active:scale-95 inline-flex items-center gap-1 text-[12.5px] font-semibold shrink-0 transition-all cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <span>ถามเลย</span>
                  <span className="material-symbols-outlined text-[17px]">
                    send
                  </span>
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
