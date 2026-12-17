// Cat Crew bridge for //SYSTEM.
//
// This file sits in front of worker.js and changes nothing in it:
//  - When LOCK IN syncs (POST /api/sync/lockin), worker.js handles it exactly as before.
//    If the sync was accepted, this file also saves a small daily summary.
//  - GET /api/cats hands that summary to the Cat Crew widget.
//
// The summary holds only: grams of protein per day, lift yes/no, cardio yes/no, and your
// protein target, for the last 14 logged days. No weight, calories, meals or sleep.
// The address has no password, so anyone who has it can read those numbers.

import worker from "./worker.js";

const KEY = "cats_feed";
const DAYS = 14;

const isCardio = (w) =>
  w.cardio === true || w.pb === "pb-cond" || (Array.isArray(w.muscles) && w.muscles.some((m) => (Array.isArray(m) ? m[0] : m) === "cardio"));

export function summarize(data, now = Date.now()) {
  const meals = data.meals || {}, workouts = data.workouts || {};
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  const names = [...new Set([...Object.keys(meals), ...Object.keys(workouts)])].filter(isDay).sort().slice(-DAYS);
  const days = {};
  for (const d of names) {
    const list = (workouts[d] || []).filter(Boolean);
    const grams = (meals[d] || []).reduce((sum, m) => sum + (Number(m && m.protein) || 0), 0);
    days[d] = {
      p: Math.round(grams),
      l: list.some((w) => !isCardio(w) && !w.isCore) ? 1 : 0,
      c: list.some(isCardio) ? 1 : 0,
    };
  }
  return { v: 1, at: now, target: Number(data.config && data.config.proteinTarget) || null, days };
}

async function save(env, data) {
  await env.DB.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
    .bind(KEY, JSON.stringify(summarize(data))).run();
}

async function read(env) {
  const row = await env.DB.prepare("SELECT v FROM kv WHERE k = ?").bind(KEY).first();
  return row ? row.v : JSON.stringify({ v: 1, at: null, target: null, days: {} });
}

export default {
  ...worker,

  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname.replace(/\/+$/, "");

    if (path === "/api/cats" && request.method === "GET") {
      return new Response(await read(env), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }

    if (path === "/api/sync/lockin" && request.method === "POST") {
      const copy = request.clone();
      const response = await worker.fetch(request, env, ctx);
      if (response.ok) {
        // A problem here must never break the LOCK IN sync itself.
        try {
          const body = await copy.json();
          if (body && body.data) await save(env, body.data);
        } catch (err) {
          console.error("Cat Crew summary failed:", err);
        }
      }
      return response;
    }

    return worker.fetch(request, env, ctx);
  },
};
