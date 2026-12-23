// HTTP server for the scoring screens. No dependencies: node:http only, so the
// laptop needs nothing but Node and works with no internet at all.

import { createServer, type IncomingMessage, type ServerResponse, type RequestListener } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { Store, StoreError, isRoutine } from "./store.ts";
import { deleteEvent, newCompetition, renameJudge, saveCoachCard, saveCompetition, saveEntries, saveEvent, savePanel, setupState } from "./setup.ts";
import { PANELS, type Panel } from "./routine-event.ts";

const WEB = fileURLToPath(new URL("../web/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
};
const PAGES: Record<string, string> = { "/": "index.html", "/tablet-setup": "tablet-setup.html", "/judge": "judge.html", "/recorder": "recorder.html", "/setup": "setup.html", "/results": "results.html", "/live": "live.html" };

export interface AppOptions {
  /** Serve https with this certificate and key (PEM). */
  tls?: { cert: Buffer; key: Buffer };
  /** The competition certificate authority, offered for download at /competition-ca.crt. */
  caCert?: Buffer;
}

export function createApp(store: Store, opts: AppOptions = {}) {
  const handler: RequestListener = async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      if (url.pathname === "/competition-ca.crt") return sendCa(res, opts.caCert);
      if (url.pathname.startsWith("/api/")) return await api(store, req, res, url);
      return await serveStatic(url.pathname, res);
    } catch (e) {
      if (e instanceof StoreError) return send(res, e.status, { error: e.message });
      console.error(e);
      send(res, 500, { error: String((e as Error)?.message ?? e) });
    }
  };
  return opts.tls ? createHttpsServer(opts.tls, handler) : createServer(handler);
}

/**
 * Plain-http companion when the main server is https: tablets that don't trust the
 * certificate yet can fetch it here (/tablet-setup), everything else is sent to https.
 */
export function createSetupApp(httpsPort: number, caCert: Buffer) {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/competition-ca.crt") return sendCa(res, caCert);
    if (url.pathname === "/tablet-setup" || url.pathname === "/tablet-setup.html") return serveStatic("/tablet-setup.html", res);
    if (url.pathname === "/style.css") return serveStatic("/style.css", res);
    const host = (req.headers.host ?? "localhost").replace(/:\d+$/, "");
    res.writeHead(302, { location: `https://${host}:${httpsPort}${url.pathname}${url.search}` });
    res.end();
  });
}

function sendCa(res: ServerResponse, ca?: Buffer) {
  if (!ca) return send(res, 404, { error: "this server has no certificate authority; see README (https)" });
  res.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="competition-ca.crt"' });
  res.end(ca);
}

async function api(store: Store, req: IncomingMessage, res: ServerResponse, url: URL) {
  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "") || undefined;
  const device = String(req.headers["x-device"] ?? req.socket.remoteAddress ?? "?").slice(0, 60);
  const route = `${req.method} ${url.pathname}`;
  const body = req.method === "POST" ? await readJson(req) : {};

  switch (route) {
    case "GET /api/health": return send(res, 200, { ok: true, time: new Date().toISOString() });
    case "GET /api/setup": // what the login screens need: events, figures, seats
      return send(res, 200, {
        competition: store.state.competition,
        events: store.state.events.map((ev) => (isRoutine(ev)
          ? { kind: "routine", id: ev.id, title: ev.title, panels: (Object.keys(PANELS) as Panel[]).map((id) => ({ id, name: PANELS[id], judges: ev.panels[id] })) }
          : { kind: "figures", id: ev.id, title: ev.title, figures: ev.figures, judges: ev.judges, seats: store.rules(ev).judges })),
      });
    case "POST /api/login": {
      const s = store.login(body, device);
      return send(res, 200, { token: s.token, role: s.role, name: s.name, eventId: s.eventId, panel: s.panel, seat: s.seat });
    }
    case "GET /api/judge/lineup": return send(res, 200, store.lineup(store.auth(token, "judge")));
    case "POST /api/judge/marks": {
      const sess = store.auth(token, "judge");
      if (!Array.isArray(body.submissions)) throw new StoreError("submissions must be a list");
      return send(res, 200, { results: store.submitMarks(sess, body.submissions) });
    }
    case "POST /api/judge/cards": {
      const sess = store.auth(token, "judge");
      if (!Array.isArray(body.submissions)) throw new StoreError("submissions must be a list");
      return send(res, 200, { results: store.submitCards(sess, body.submissions) });
    }
    case "GET /api/recorder/state": {
      store.auth(token, "recorder");
      const since = Number(url.searchParams.get("since"));
      if (since && since === store.state.rev) return send(res, 200, { rev: store.state.rev, unchanged: true, tablets: store.tablets() });
      return send(res, 200, store.recorderState());
    }
    case "POST /api/recorder/correct": store.correctMark(store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/correct-card": store.correctCard(store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/penalty": store.addPenalty(store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/penalty/remove": store.removePenalty(store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/entry-status": store.setEntryStatus(store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/reset-pin": store.resetJudgePin(store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/publish": return send(res, 200, { version: store.publish(store.auth(token, "recorder"), body) });
    case "GET /api/recorder/setup": store.auth(token, "recorder"); return send(res, 200, setupState(store));
    case "POST /api/recorder/setup/competition": saveCompetition(store, store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/setup/new-competition": return send(res, 200, { folder: newCompetition(store, store.auth(token, "recorder"), body) });
    case "POST /api/recorder/setup/event": return send(res, 200, saveEvent(store, store.auth(token, "recorder"), body));
    case "POST /api/recorder/setup/event/delete": deleteEvent(store, store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/setup/panel": savePanel(store, store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/setup/rename-judge": renameJudge(store, store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "POST /api/recorder/setup/entries": return send(res, 200, { messages: saveEntries(store, store.auth(token, "recorder"), body) });
    case "POST /api/recorder/setup/coach-card": saveCoachCard(store, store.auth(token, "recorder"), body); return send(res, 200, { ok: true });
    case "GET /api/public/index": return send(res, 200, store.publicIndex());
    case "GET /api/public/sheet": {
      const v = url.searchParams.get("v");
      return send(res, 200, store.sheet(url.searchParams.get("event") ?? "", v ? Number(v) : undefined));
    }
  }
  send(res, 404, { error: "no such API" });
}

async function serveStatic(pathname: string, res: ServerResponse) {
  const file = PAGES[pathname] ?? normalize(pathname).replace(/^[/\\]+/, "");
  if (file.includes("..")) return send(res, 400, { error: "bad path" });
  try {
    const data = await readFile(join(WEB, file));
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(data);
  } catch {
    send(res, 404, { error: "not found" });
  }
}

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { raw += c; if (raw.length > 1_000_000) reject(new StoreError("request too large", 413)); });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new StoreError("bad JSON")); } });
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
