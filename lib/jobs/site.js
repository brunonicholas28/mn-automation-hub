// /api/site: the visit counter for marinanicholas.com (see lib/site.js).
//
// Routed through api/cron/run.js (?job=site) because api/ is at Vercel
// Hobby's 12-function cap; vercel.json rewrites /api/site here.
//
//   POST /api/site                      beacon from the site (public, CORS)
//        {e:"view", p:<path>, r:<referrer host>, u:<utm_source>, n:<nav type>}
//        {e:"click", p:<path>, t:"report"|"session"|"calendly"}
//   GET  /api/site?view=stats&from=YYYY-MM-DD&to=YYYY-MM-DD
//        totals for a UTC date range (default: the last 7 full days)
//   GET  /api/site?view=weeks&n=8
//        Tuesday-to-Monday windows, for the weekly report and /pipeline
//
// Reads are open: they return counts only, like /api/organic?view=stats.

import { recordHit, rangeStats, weeklySeries, isBot, utcDay, addDays, markFirstDay } from "../site.js";

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
}

function readBody(req) {
  const b = req.body;
  if (!b) return {};
  if (typeof b === "object") return b;
  try {
    return JSON.parse(b);
  } catch {
    return {};
  }
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export default async function site(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();

  if (req.method === "POST") {
    try {
      if (isBot(req.headers["user-agent"])) return res.status(200).json({ ok: true, counted: false, reason: "crawler" });
      const b = readBody(req);
      const e = b.e === "click" ? "click" : b.e === "view" ? "view" : null;
      if (!e) return res.status(200).json({ ok: true, counted: false, reason: "unknown event" });
      const out = await recordHit({
        e,
        p: String(b.p || "").slice(0, 200),
        r: String(b.r || "").slice(0, 120),
        u: String(b.u || "").slice(0, 40),
        t: String(b.t || "").slice(0, 20),
        n: String(b.n || "").slice(0, 20),
      });
      if (out.counted) await markFirstDay();
      return res.status(200).json({ ok: true, ...out });
    } catch (err) {
      // Fire-and-forget: a counting failure must never show on the website.
      console.error("site beacon failed:", err);
      return res.status(200).json({ ok: false, counted: false });
    }
  }

  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "GET or POST" });

  const view = String(req.query.view || "stats");
  try {
    if (view === "weeks") {
      const n = Math.max(1, Math.min(26, parseInt(req.query.n, 10) || 8));
      return res.status(200).json({ ok: true, ...(await weeklySeries(n)) });
    }
    if (view === "stats") {
      const yesterday = addDays(utcDay(), -1);
      const to = YMD.test(String(req.query.to)) ? String(req.query.to) : yesterday;
      const from = YMD.test(String(req.query.from)) ? String(req.query.from) : addDays(to, -6);
      if (from > to) return res.status(400).json({ ok: false, error: "from is after to" });
      return res.status(200).json({ ok: true, utc: true, ...(await rangeStats(from, to)) });
    }
    return res.status(400).json({ ok: false, error: "view must be stats or weeks" });
  } catch (err) {
    console.error("site stats failed:", err);
    return res.status(500).json({ ok: false, error: String(err.message || err) });
  }
}
