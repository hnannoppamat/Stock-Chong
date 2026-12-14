export default function handler(_req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (typeof res.status === "function" && typeof res.json === "function") {
    res.status(200).json({ ok: true, runtime: "vercel" });
    return;
  }
  res.statusCode = 200;
  res.end(JSON.stringify({ ok: true, runtime: "vercel" }));
}
