"use strict";

const http = require("http");
const crypto = require("crypto");

const MAX_BODY_BYTES = 1024 * 1024;

const sendJson = (res, statusCode, body, headers = {}) => {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
};

// Compares secrets in constant time. Hashing first gives equal-length inputs,
// so the comparison doesn't reveal the secret's length either.
const secretsMatch = (provided, expected) => {
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
};

const hasValidBearerToken = (req, token) => {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
  return !!match && secretsMatch(match[1].trim(), token);
};

/**
 * Todoist signs webhook deliveries with an HMAC-SHA256 of the raw request
 * body, keyed with the app's client secret, sent base64-encoded in the
 * X-Todoist-Hmac-SHA256 header.
 */
const hasValidTodoistSignature = (req, rawBody, clientSecret) => {
  const signature = req.headers["x-todoist-hmac-sha256"];
  if (!signature) {
    return false;
  }
  const expected = crypto
    .createHmac("sha256", clientSecret)
    .update(rawBody)
    .digest();
  const provided = Buffer.from(signature, "base64");
  return (
    provided.length === expected.length &&
    crypto.timingSafeEqual(provided, expected)
  );
};

class BodyTooLargeError extends Error {}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"]) > MAX_BODY_BYTES) {
      req.resume();
      reject(new BodyTooLargeError());
      return;
    }
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return; // discard the rest; the response closes the connection
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        reject(new BodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

const todoistEventName = (rawBody) => {
  try {
    return JSON.parse(rawBody.toString("utf8")).event_name || "unknown";
  } catch {
    return "unknown";
  }
};

/**
 * Creates the daemon's HTTP server.
 *
 *   GET  /healthz           liveness, no auth, never triggers a sync
 *   GET  /status            scheduler status (bearer token)
 *   POST /sync              trigger a sync (bearer token)
 *   POST /webhooks/todoist  trigger a sync (Todoist HMAC signature); only
 *                           available when todoistClientSecret is set
 */
const createServer = ({
  scheduler,
  logger,
  triggerToken,
  todoistClientSecret,
}) => {
  if (!triggerToken) {
    throw new Error("A trigger token is required");
  }

  const routes = {
    "/healthz": {
      GET: (req, res) => sendJson(res, 200, { status: "ok" }),
    },
    "/status": {
      GET: (req, res) => {
        if (!requireBearer(req, res)) return;
        sendJson(res, 200, scheduler.status());
      },
    },
    "/sync": {
      POST: (req, res) => {
        req.resume(); // the body is ignored
        if (!requireBearer(req, res)) return;
        trigger(res, "http");
      },
    },
  };

  if (todoistClientSecret) {
    routes["/webhooks/todoist"] = {
      POST: async (req, res) => {
        const rawBody = await readBody(req);
        if (!hasValidTodoistSignature(req, rawBody, todoistClientSecret)) {
          logger.warn("Rejected Todoist webhook with an invalid signature");
          sendJson(res, 401, { error: "invalid signature" });
          return;
        }
        logger.info(`Todoist webhook received: ${todoistEventName(rawBody)}`);
        trigger(res, "todoist-webhook");
      },
    };
  }

  const requireBearer = (req, res) => {
    if (hasValidBearerToken(req, triggerToken)) {
      return true;
    }
    logger.warn(`Rejected unauthenticated ${req.method} ${req.url}`);
    sendJson(
      res,
      401,
      { error: "unauthorized" },
      { "WWW-Authenticate": "Bearer" },
    );
    return false;
  };

  const trigger = (res, source) => {
    const result = scheduler.trigger(source);
    logger.info(`Sync requested (trigger: ${source}): ${result}`);
    if (result === "stopped") {
      sendJson(res, 503, { result });
      return;
    }
    sendJson(res, 202, { result });
  };

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    const route = routes[pathname];
    if (!route) {
      req.resume();
      sendJson(res, 404, { error: "not found" });
      return;
    }
    const handler = route[req.method];
    if (!handler) {
      req.resume();
      sendJson(
        res,
        405,
        { error: "method not allowed" },
        { Allow: Object.keys(route).join(", ") },
      );
      return;
    }
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        sendJson(
          res,
          413,
          { error: "payload too large" },
          {
            Connection: "close",
          },
        );
        return;
      }
      logger.error(`Error handling ${req.method} ${pathname}:`, err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "internal error" });
      }
    }
  });
  server.requestTimeout = 30 * 1000;
  server.headersTimeout = 10 * 1000;
  return server;
};

module.exports = { createServer, MAX_BODY_BYTES };
