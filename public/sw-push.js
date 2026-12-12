/* Service Worker Web Push & Notification Click Handler for ร้านจง Dénew Bag Store */
/* Loaded via Workbox importScripts in production PWA and directly in dev preview. */

self.addEventListener("push", (event) => {
  let payload = {
    type: "new_order",
    title: "แจ้งเตือนใหม่จาก ร้านจง Dénew Bag Store",
    body: "แตะเพื่อเปิดดูรายละเอียดในแอพ",
    url: "/",
    tag: "denew-push-general",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          type: typeof parsed.type === "string" ? parsed.type : payload.type,
          title:
            typeof parsed.title === "string" && parsed.title.trim()
              ? parsed.title.trim()
              : payload.title,
          body:
            typeof parsed.body === "string" && parsed.body.trim()
              ? parsed.body.trim()
              : payload.body,
          url:
            typeof parsed.url === "string" && parsed.url.startsWith("/")
              ? parsed.url
              : "/",
          tag:
            typeof parsed.tag === "string" && parsed.tag.trim()
              ? parsed.tag.trim()
              : payload.tag,
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text.slice(0, 220);
      } catch {
        // use defaults
      }
    }
  }

  const options = {
    body: payload.body,
    icon: "/pwa-192x192.png",
    badge: "/pwa-192x192.png",
    tag: payload.tag,
    renotify: true,
    vibrate:
      payload.type === "new_order" ? [200, 80, 200, 80, 260] : [160, 80, 160],
    data: {
      url: payload.url,
      type: payload.type,
    },
  };

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(payload.title, options);
      try {
        const allClients = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        for (const client of allClients) {
          client.postMessage({
            type: "PUSH_RECEIVED",
            pushType: payload.type,
            title: payload.title,
            body: payload.body,
          });
        }
      } catch {
        // non-fatal
      }
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetUrl =
    typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/";

  let targetTab = "";
  try {
    const parsedUrl = new URL(targetUrl, self.location.origin);
    targetTab = parsedUrl.searchParams.get("openTab") || "";
  } catch {
    targetTab = "";
  }

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of allClients) {
        try {
          const clientUrl = new URL(client.url);
          if (
            clientUrl.origin === self.location.origin &&
            !clientUrl.searchParams.has("shop") &&
            !clientUrl.searchParams.has("track")
          ) {
            if ("focus" in client) {
              await client.focus();
            }
            if (targetTab) {
              client.postMessage({ type: "OPEN_TAB", tab: targetTab });
            }
            return;
          }
        } catch {
          // continue
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
