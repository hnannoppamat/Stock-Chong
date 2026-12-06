import { auth } from "../firebase";

export async function generateProductSearchTagsFromPhoto(params: {
  imageUrl?: string;
  imageDataUrl?: string;
  name?: string;
  category?: string;
}): Promise<{ ok: boolean; tags?: string; error?: string }> {
  const user = auth.currentUser;
  if (!user) {
    return { ok: false, error: "กรุณาเข้าสู่ระบบร้านค้าก่อนใช้งาน" };
  }

  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/api/products/auto-tags", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        "X-Requested-With": "DenewStock",
      },
      body: JSON.stringify({
        imageUrl: params.imageUrl || "",
        imageDataUrl: params.imageDataUrl || "",
        name: params.name || "",
        category: params.category || "",
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      tags?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error:
          data.error || "ไม่สามารถสร้างคำค้นจากรูปได้ในขณะนี้ กรุณาลองใหม่",
      };
    }
    return { ok: true, tags: (data.tags || "").trim() };
  } catch {
    return {
      ok: false,
      error: "เชื่อมต่อระบบสร้างคำค้นไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
    };
  }
}
