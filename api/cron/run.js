// One serverless function that runs all four scheduled jobs.
//
// Vercel Hobby allows 12 serverless functions per deployment and every file
// under api/ counts as one. Four separate cron endpoints used four slots for
// what is really one concern, so the job bodies now live in lib/jobs/ (files
// under lib/ are not functions) and this file dispatches to them by name.
//
// Call it as /api/cron/run?job=<name>. The four old URLs
// (/api/cron/apollo-sync and friends) are preserved by rewrites in
// vercel.json, so Vercel Cron, the GitHub Actions workflows and anything
// else that already points at them keeps working unchanged. Rewrites pass
// the query string through, so ?key= and ?live= still reach the job.

import apolloSync from "../../lib/jobs/apollo-sync.js";
import linkedinScore from "../../lib/jobs/linkedin-score.js";
import pollFunnel from "../../lib/jobs/poll-funnel.js";
import recoveryClicked from "../../lib/jobs/recovery-clicked.js";
import generateHooks from "../../lib/jobs/generate-hooks.js";
import hookIo from "../../lib/jobs/hook-io.js";
import creditCheck from "../../lib/jobs/credit-check.js";
import funnelWatchdog from "../../lib/jobs/funnel-watchdog.js";
import sendAudit from "../../lib/jobs/send-audit.js";
import sessionRecovery from "../../lib/jobs/session-recovery.js";
import organic from "../../lib/jobs/organic.js";
import organicDigest from "../../lib/jobs/organic-digest.js";
import site from "../../lib/jobs/site.js";

export const config = { maxDuration: 60 };

const JOBS = {
  "apollo-sync": apolloSync,
  "linkedin-score": linkedinScore,
  "poll-funnel": pollFunnel,
  "recovery-clicked": recoveryClicked,
  "generate-hooks": generateHooks,
  "hook-io": hookIo,
  "credit-check": creditCheck,
  "funnel-watchdog": funnelWatchdog,
  "send-audit": sendAudit,
  "session-recovery": sessionRecovery,
  // Not a cron: the organic LinkedIn page and its API, routed here because
  // api/ is at the 12-function cap. It does its own auth (ORGANIC_KEY).
  organic,
  "organic-digest": organicDigest,
  // Not a cron: the marinanicholas.com visit counter (beacon + stats).
  site,
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const job = String(req.query.job || "").trim();
  const run = Object.prototype.hasOwnProperty.call(JOBS, job) ? JOBS[job] : null;

  if (!run) {
    return res.status(404).json({
      ok: false,
      error: job ? "unknown job: " + job : "job is required",
      knownJobs: Object.keys(JOBS),
    });
  }

  return run(req, res);
}
