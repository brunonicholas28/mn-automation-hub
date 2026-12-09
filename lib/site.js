// Visits to marinanicholas.com, counted without cookies.
//
// Added 2026-12-09. The main site (Landingsite) had no analytics at all, so the
// weekly report could say nothing about total visits, where visitors came from
// (LinkedIn, Google, AI assistants) or how many went on to the report. A small
// script on every page posts here (see snippets/landingsite-site-beacon.html)
// and this file keeps day-by-day counters in Upstash.
//
// What is stored: counters only, per UTC day, in one hash per day
// (site:day:YYYY-MM-DD). No IP, no user agent, no cookie, no identifier. The
// user agent is read only to drop crawlers and is never written anywhere.
//
// Definitions:
//   views   every page load on marinanicholas.com
//   visits  page loads that arrive from outside the site (another site, a
//           search engine, an app, or typed in), excluding reloads and
//           back/forward. Without cookies a person who comes back twice in a
//           day is two visits; that is the trade for needing no consent banner.
//   src:*   visits by where they came from (linkedin, google, bing, ai, email,
//           social, own, direct, other)
//   page:*  views by page; land:* visits by the page they landed on
//   click:* clicks on links to the report, the free-session page or Calendly

import { Redis } from "@upstash/redis";

const kv = Redis.fromEnv();
const KEY = (day) => `site:day:${day}`;
const TTL_SECONDS = 400 * 24 * 3600;

export const SOURCES = ["linkedin", "google", "bing", "ai", "email", "social", "own", "direct", "other"];
export const CLICK_KINDS = ["report", "session", "calendly"];

const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|embedly|pingdom|uptime|monitor|curl|wget|python|java\/|go-http/i;

export function isBot(ua) {
  return !ua || BOT_UA.test(String(ua));
}

export function utcDay(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function addDays(ymd, n) {
  const d = new Date(ymd + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// The page a view belongs to: the path without slashes, "home" for the root.
export function cleanPage(raw) {
  const s = String(raw || "").split(/[?#]/)[0].toLowerCase().replace(/^\/+|\/+$/g, "");
  const p = s.replace(/[^a-z0-9\-/]/g, "").slice(0, 80);
  return p || "home";
}

// Where a visit came from. utm_source on the landing URL wins over the
// referrer, because LinkedIn's apps and many email clients send no referrer.
export function classifySource(refHost, utmSource) {
  const u = String(utmSource || "").toLowerCase();
  if (u) {
    if (/linkedin|^li$/.test(u)) return "linkedin";
    if (/google/.test(u)) return "google";
    if (/bing/.test(u)) return "bing";
    if (/chatgpt|openai|perplexity|gemini|copilot|claude/.test(u)) return "ai";
    if (/email|newsletter|kajabi|instantly|mail/.test(u)) return "email";
    if (/facebook|instagram|twitter|^x$|youtube|tiktok/.test(u)) return "social";
    if (u === "website") return "own";
  }
  const h = String(refHost || "").toLowerCase().replace(/^www\./, "");
  if (!h) return "direct";
  if (/(^|\.)marinanicholas\.com$/.test(h)) return "own";
  if (/(^|\.)linkedin\.com$|^lnkd\.in$/.test(h)) return "linkedin";
  if (/chatgpt\.com$|openai\.com$|perplexity\.ai$|gemini\.google\.com$|copilot\.microsoft\.com$|claude\.ai$|you\.com$|phind\.com$/.test(h)) return "ai";
  if (/mail\.|outlook\.|kajabi|substack/.test(h)) return "email";
  if (/(^|\.)google\.[a-z.]+$/.test(h)) return "google";
  if (/(^|\.)bing\.com$|duckduckgo\.com$|(^|\.)yahoo\.com$|ecosia\.org$|brave\.com$/.test(h)) return h.includes("bing") ? "bing" : "other";
  if (/facebook\.com$|instagram\.com$|^t\.co$|twitter\.com$|^x\.com$|youtube\.com$|tiktok\.com$/.test(h)) return "social";
  return "other";
}

// Record one beacon. Returns what was counted, for the response body.
export async function recordHit({ e, p, r, u, t, n }) {
  const day = utcDay();
  const key = KEY(day);
  const page = cleanPage(p);
  const ops = [];

  if (e === "click") {
    const kind = CLICK_KINDS.includes(String(t)) ? String(t) : null;
    if (!kind) return { counted: false, reason: "unknown click target" };
    ops.push(kv.hincrby(key, `click:${kind}`, 1));
    ops.push(kv.hincrby(key, `clickpage:${page}`, 1));
    await Promise.all(ops);
    await kv.expire(key, TTL_SECONDS);
    return { counted: true, day, click: kind };
  }

  ops.push(kv.hincrby(key, "views", 1));
  ops.push(kv.hincrby(key, `page:${page}`, 1));

  const source = classifySource(r, u);
  const navType = String(n || "navigate");
  const entry = source !== "own" && navType !== "reload" && navType !== "back_forward";
  if (entry) {
    ops.push(kv.hincrby(key, "visits", 1));
    ops.push(kv.hincrby(key, `src:${source}`, 1));
    ops.push(kv.hincrby(key, `land:${page}`, 1));
  }
  await Promise.all(ops);
  await kv.expire(key, TTL_SECONDS);
  return { counted: true, day, visit: entry, source: entry ? source : null };
}

function emptyTotals() {
  return { views: 0, visits: 0, sources: {}, clicks: {}, pages: {}, landing: {}, clickPages: {} };
}

function addInto(t, h) {
  for (const [k, raw] of Object.entries(h || {})) {
    const v = Number(raw) || 0;
    if (k === "views") t.views += v;
    else if (k === "visits") t.visits += v;
    else if (k.startsWith("src:")) t.sources[k.slice(4)] = (t.sources[k.slice(4)] || 0) + v;
    else if (k.startsWith("click:")) t.clicks[k.slice(6)] = (t.clicks[k.slice(6)] || 0) + v;
    else if (k.startsWith("page:")) t.pages[k.slice(5)] = (t.pages[k.slice(5)] || 0) + v;
    else if (k.startsWith("land:")) t.landing[k.slice(5)] = (t.landing[k.slice(5)] || 0) + v;
    else if (k.startsWith("clickpage:")) t.clickPages[k.slice(10)] = (t.clickPages[k.slice(10)] || 0) + v;
  }
  return t;
}

function top(obj, n) {
  return Object.entries(obj)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([page, count]) => ({ page, count }));
}

// Totals for an inclusive UTC date range, plus the day-by-day line.
export async function rangeStats(from, to, { topN = 15 } = {}) {
  const days = [];
  for (let d = from; d <= to && days.length < 400; d = addDays(d, 1)) days.push(d);
  const hashes = await Promise.all(days.map((d) => kv.hgetall(KEY(d))));
  const totals = emptyTotals();
  const byDay = days.map((d, i) => {
    const h = hashes[i] || {};
    addInto(totals, h);
    return { day: d, views: Number(h.views) || 0, visits: Number(h.visits) || 0 };
  });
  const clicksTotal = Object.values(totals.clicks).reduce((a, b) => a + b, 0);
  return {
    from,
    to,
    views: totals.views,
    visits: totals.visits,
    sources: Object.fromEntries(SOURCES.map((s) => [s, totals.sources[s] || 0])),
    clicks: Object.fromEntries(CLICK_KINDS.map((k) => [k, totals.clicks[k] || 0])),
    clicksTotal,
    topPages: top(totals.pages, topN),
    topLanding: top(totals.landing, topN),
    clicksByPage: top(totals.clickPages, topN),
    byDay,
    firstDay: await firstDay(),
  };
}

// The day counting began, so a reader can tell "0 visits" from "not yet live".
async function firstDay() {
  return (await kv.get("site:first-day")) || null;
}

export async function markFirstDay() {
  await kv.set("site:first-day", utcDay(), { nx: true });
}

// Tuesday-to-Monday windows, matching the weekly LinkedIn report. Returns the
// last `n` complete windows plus the current partial one, oldest first.
// Reads each day's hash once and caches the result for 15 minutes, because
// /pipeline refreshes every 5 minutes while it is open.
const WEEKLY_CACHE = "site:weekly-cache";

export async function weeklySeries(n = 8) {
  const today = utcDay();
  const cached = await kv.get(WEEKLY_CACHE);
  if (cached && cached.n === n && cached.today === today && Date.now() - cached.at < 15 * 60 * 1000) return cached.data;

  const d = new Date(today + "T12:00:00Z");
  const sinceTue = (d.getUTCDay() + 5) % 7; // Tue -> 0, Wed -> 1, ... Mon -> 6
  const curFrom = addDays(today, -sinceTue);
  const first = await firstDay();
  const windows = [];
  for (let i = n; i >= 0; i--) {
    const from = addDays(curFrom, -7 * i);
    const to = i === 0 ? today : addDays(from, 6);
    if (first && to < first) continue;
    windows.push({ from, to, partial: i === 0 });
  }
  const series = [];
  if (first) {
    const start = windows.length ? (windows[0].from < first ? first : windows[0].from) : today;
    const days = [];
    for (let x = start; x <= today; x = addDays(x, 1)) days.push(x);
    const hashes = await Promise.all(days.map((x) => kv.hgetall(KEY(x))));
    const byDay = Object.fromEntries(days.map((x, i) => [x, hashes[i] || {}]));
    for (const w of windows) {
      const t = emptyTotals();
      for (let x = w.from; x <= w.to; x = addDays(x, 1)) if (byDay[x]) addInto(t, byDay[x]);
      series.push({
        from: w.from,
        to: w.to,
        partial: w.partial,
        visits: t.visits,
        views: t.views,
        linkedin: t.sources.linkedin || 0,
        google: t.sources.google || 0,
        ai: t.sources.ai || 0,
        clicks: Object.values(t.clicks).reduce((a, b) => a + b, 0),
        report: t.clicks.report || 0,
      });
    }
  }
  const data = { firstDay: first, series };
  await kv.set(WEEKLY_CACHE, { at: Date.now(), n, today, data });
  return data;
}
