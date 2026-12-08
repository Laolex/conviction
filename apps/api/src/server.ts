import Fastify from "fastify";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { config, redact } from "./config";
import { makePool } from "./db";
import { loadSession, COOKIE } from "./auth";
import { ApiError } from "./errors";
import { checkProviders, providerStatus } from "./rpc";
import { refreshMarkets, markStale } from "./markets";
import { coreRoutes } from "./routes/core";
import { researchRoutes } from "./routes/research";
import { labRoutes } from "./routes/lab";
import { updateRoutes } from "./routes/updates";
import { wsRoutes } from "./ws";

export async function build(opts: { poll?: boolean } = {}) {
  const db = makePool();
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info", redact: ["req.headers.cookie", "req.headers['x-conviction-csrf']", "req.headers.authorization"],
      serializers: { req: (r: any) => ({ method: r.method, url: redact(String(r.url).replace(/#.*/, "")) }) } },
    bodyLimit: 64 * 1024,
    trustProxy: false,
  });
  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: 4096 } });

  app.decorateRequest("session", null);
  app.addHook("onRequest", async (req) => { req.session = await loadSession(db, req.cookies[COOKIE]); });
  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Content-Type-Options", "nosniff");
    return payload;
  });
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send({ code: err.code, status: err.status, title: err.message, fields: err.fields, ...(err.extra ?? {}), request_id: req.id });
    }
    if (err?.validation || err?.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE" || err?.statusCode === 400) return reply.code(400).send({ code: "validation_error", status: 400, title: "Bad request.", request_id: req.id });
    if (err?.statusCode === 413) return reply.code(413).send({ code: "too_large", status: 413, title: "Request too large.", request_id: req.id });
    if (err?.name === "RpcError") return reply.code(503).send({ code: "rpc_unavailable", status: 503, title: "Chain data is unavailable right now. Nothing was recorded.", request_id: req.id });
    req.log.error({ err: redact(String(err?.stack ?? err)) }, "unhandled");
    return reply.code(500).send({ code: "internal", status: 500, title: "Internal error.", request_id: req.id });
  });

  coreRoutes(app, db);
  researchRoutes(app, db);
  labRoutes(app, db);
  updateRoutes(app, db);
  wsRoutes(app, db);

  await checkProviders();
  app.log.info({ providers: providerStatus.map((p) => ({ label: p.label, operator: p.operator, ok: p.ok, error: p.error })) }, "rpc providers");

  let timer: NodeJS.Timeout | undefined;
  if (opts.poll !== false) {
    const tick = async () => {
      try { await refreshMarkets(db, (m) => app.log.info(m)); }
      catch (e) { app.log.warn({ err: redact((e as Error).message) }, "market refresh failed; serving stale cache"); await markStale(db, (e as Error).message).catch(() => {}); }
    };
    await tick();
    timer = setInterval(tick, 60_000);
  }
  app.addHook("onClose", async () => { if (timer) clearInterval(timer); await db.end(); });
  return { app, db };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  build().then(({ app }) => app.listen({ host: process.env.API_HOST ?? "127.0.0.1", port: config.port })).catch((e) => { console.error(redact(String(e?.stack ?? e))); process.exit(1); });
}
