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

// How far X-OpenTodo-Timestamp may be from now, either way, to limit replays.
const OPENTODO_TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

/**
 * OpenTodo signs webhook deliveries with an HMAC-SHA256 of
 * "<X-OpenTodo-Timestamp>.<raw body>", keyed with the webhook secret
 * (including its whsec_ prefix), sent as "v1=<hex>" in X-OpenTodo-Signature.
 * The timestamp is Unix seconds and is part of what's signed.
 */
const hasValidOpenTodoSignature = (req, rawBody, secret, nowMs) => {
  const timestamp = req.headers["x-opentodo-timestamp"];
  const signature = req.headers["x-opentodo-signature"];
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) {
    return false;
  }
  const ageSeconds = Math.abs(nowMs / 1000 - Number(timestamp));
  if (ageSeconds > OPENTODO_TIMESTAMP_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = Buffer.from(
    "v1=" +
      crypto
        .createHmac("sha256", secret)
        .update(`${timestamp}.`)
        .update(rawBody)
        .digest("hex"),
  );
  const provided = Buffer.from(signature);
  return (
    provided.length === expected.length &&
    crypto.timingSafeEqual(provided, expected)
  );
};

// OpenTodo events that can change what syncs to Habitica.
const OPENTODO_SYNC_EVENTS = /^(task|project|import)\./;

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
 *   POST /webhooks/opentodo trigger a sync (OpenTodo HMAC signature); only
 *                           available when openTodoWebhookSecret is set
 */
const createServer = ({
  scheduler,
  logger,
  triggerToken,
  todoistClientSecret,
  openTodoWebhookSecret,
  now = Date.now,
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

  if (openTodoWebhookSecret) {
    routes["/webhooks/opentodo"] = {
      POST: async (req, res) => {
        const rawBody = await readBody(req);
        if (
          !hasValidOpenTodoSignature(req, rawBody, openTodoWebhookSecret, now())
        ) {
          logger.warn(
            "Rejected OpenTodo webhook with an invalid or expired signature",
          );
          sendJson(res, 401, { error: "invalid signature" });
          return;
        }
        // Read the event from the signed body, not the unsigned header.
        let event;
        try {
          event = JSON.parse(rawBody.toString("utf8")).event;
        } catch {
          sendJson(res, 400, { error: "invalid JSON" });
          return;
        }
        if (typeof event !== "string") {
          sendJson(res, 400, { error: "missing event" });
          return;
        }
        logger.info(`OpenTodo webhook received: ${event}`);
        if (event === "ping") {
          sendJson(res, 200, { result: "pong" });
          return;
        }
        if (!OPENTODO_SYNC_EVENTS.test(event)) {
          sendJson(res, 202, { result: "ignored" });
          return;
        }
        trigger(res, "opentodo-webhook");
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
