"use strict";

const expect = require("chai").expect;
const crypto = require("crypto");
const sinon = require("sinon");
const LoggerStub = require("./support/loggerStub");
const { createServer, MAX_BODY_BYTES } = require("../server");

const TOKEN = "t".repeat(40);
const CLIENT_SECRET = "todoist-client-secret";

const OPENTODO_SECRET = "whsec_opentodo-test-secret";
const NOW_SECONDS = 1765281600;

const signOpenTodo = (
  body,
  timestamp = NOW_SECONDS,
  secret = OPENTODO_SECRET,
) =>
  "v1=" +
  crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");

const sign = (body, secret = CLIENT_SECRET) =>
  crypto.createHmac("sha256", secret).update(body).digest("base64");

describe("server", function () {
  const start = async function (options = {}) {
    this.scheduler = {
      trigger: sinon.stub().returns("started"),
      status: sinon.stub().returns({ state: "idle" }),
    };
    this.logger = new LoggerStub();
    this.server = createServer({
      scheduler: this.scheduler,
      logger: this.logger,
      triggerToken: TOKEN,
      todoistClientSecret: CLIENT_SECRET,
      openTodoWebhookSecret: OPENTODO_SECRET,
      now: () => NOW_SECONDS * 1000,
      ...options,
    });
    await new Promise((resolve) => this.server.listen(0, resolve));
    const { port } = this.server.address();
    this.request = (path, init = {}) =>
      fetch(`http://127.0.0.1:${port}${path}`, init);
  };

  beforeEach(async function () {
    this.start = start.bind(this);
    await this.start();
  });

  afterEach(async function () {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  });

  it("requires a trigger token", function () {
    expect(() =>
      createServer({
        scheduler: this.scheduler,
        logger: this.logger,
        triggerToken: "",
      }),
    ).to.throw(/trigger token is required/);
  });

  describe("GET /healthz", function () {
    it("responds ok without auth and does not trigger a sync", async function () {
      const res = await this.request("/healthz");
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({ status: "ok" });
      expect(this.scheduler.trigger.called).to.be.false;
    });
  });

  describe("POST /sync", function () {
    const auth = { Authorization: `Bearer ${TOKEN}` };

    it("triggers a sync with a valid bearer token", async function () {
      const res = await this.request("/sync", {
        method: "POST",
        headers: auth,
      });
      expect(res.status).to.equal(202);
      expect(await res.json()).to.deep.equal({ result: "started" });
      expect(this.scheduler.trigger.calledOnceWith("http")).to.be.true;
    });

    it("returns the scheduler's result for queued and coalesced triggers", async function () {
      this.scheduler.trigger.returns("coalesced");
      const res = await this.request("/sync", {
        method: "POST",
        headers: auth,
      });
      expect(res.status).to.equal(202);
      expect(await res.json()).to.deep.equal({ result: "coalesced" });
    });

    it("returns 503 while shutting down", async function () {
      this.scheduler.trigger.returns("stopped");
      const res = await this.request("/sync", {
        method: "POST",
        headers: auth,
      });
      expect(res.status).to.equal(503);
    });

    it("rejects a missing token", async function () {
      const res = await this.request("/sync", { method: "POST" });
      expect(res.status).to.equal(401);
      expect(res.headers.get("www-authenticate")).to.equal("Bearer");
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects a wrong token", async function () {
      const res = await this.request("/sync", {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}x` },
      });
      expect(res.status).to.equal(401);
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects a token sent with a different scheme", async function () {
      const res = await this.request("/sync", {
        method: "POST",
        headers: { Authorization: `Basic ${TOKEN}` },
      });
      expect(res.status).to.equal(401);
    });

    it("returns 405 for GET", async function () {
      const res = await this.request("/sync", { headers: auth });
      expect(res.status).to.equal(405);
      expect(res.headers.get("allow")).to.equal("POST");
      expect(this.scheduler.trigger.called).to.be.false;
    });
  });

  describe("GET /status", function () {
    it("returns the scheduler status with a valid token", async function () {
      const res = await this.request("/status", {
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({ state: "idle" });
    });

    it("requires a token", async function () {
      const res = await this.request("/status");
      expect(res.status).to.equal(401);
      expect(this.scheduler.status.called).to.be.false;
    });
  });

  describe("POST /webhooks/todoist", function () {
    const body = JSON.stringify({ event_name: "item:completed" });

    it("triggers a sync with a valid signature", async function () {
      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        headers: { "X-Todoist-Hmac-SHA256": sign(body) },
        body,
      });
      expect(res.status).to.equal(202);
      expect(this.scheduler.trigger.calledOnceWith("todoist-webhook")).to.be
        .true;
      expect(this.logger.infos.some((m) => m.includes("item:completed"))).to.be
        .true;
    });

    it("rejects a missing signature", async function () {
      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        body,
      });
      expect(res.status).to.equal(401);
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects a signature made with the wrong secret", async function () {
      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        headers: { "X-Todoist-Hmac-SHA256": sign(body, "wrong-secret") },
        body,
      });
      expect(res.status).to.equal(401);
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects a tampered body", async function () {
      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        headers: { "X-Todoist-Hmac-SHA256": sign(body) },
        body: body.replace("completed", "deleted"),
      });
      expect(res.status).to.equal(401);
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("does not accept the bearer token instead of a signature", async function () {
      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}` },
        body,
      });
      expect(res.status).to.equal(401);
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects bodies over the size limit", async function () {
      const big = "x".repeat(MAX_BODY_BYTES + 1);
      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        headers: { "X-Todoist-Hmac-SHA256": sign(big) },
        body: big,
      });
      expect(res.status).to.equal(413);
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("does not exist when no client secret is configured", async function () {
      this.server.closeAllConnections();
      await new Promise((resolve) => this.server.close(resolve));
      await this.start({ todoistClientSecret: null });

      const res = await this.request("/webhooks/todoist", {
        method: "POST",
        headers: { "X-Todoist-Hmac-SHA256": sign(body) },
        body,
      });
      expect(res.status).to.equal(404);
      expect(this.scheduler.trigger.called).to.be.false;
    });
  });

  describe("POST /webhooks/opentodo", function () {
    const event = (name) =>
      JSON.stringify({ version: 1, id: "d1", event: name, data: {} });
    const deliver = function (body, headers = {}) {
      return this.request("/webhooks/opentodo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-OpenTodo-Timestamp": String(NOW_SECONDS),
          "X-OpenTodo-Signature": signOpenTodo(body),
          ...headers,
        },
        body,
      });
    };
    beforeEach(function () {
      this.deliver = deliver.bind(this);
    });

    it("verifies OpenTodo's published test vector", async function () {
      this.server.closeAllConnections();
      await new Promise((resolve) => this.server.close(resolve));
      await this.start({
        openTodoWebhookSecret: "whsec_opentodo-test-vector-secret-do-not-use",
        now: () => 1760060001 * 1000,
      });
      const body =
        '{"version":1,"id":"7d3c1f0e-0000-4000-8000-000000000001","event":"ping","time":1760060001000,"webhook_id":"0b9a2e4c-0000-4000-8000-000000000002","source":"server","data":{},"changes":{}}';
      const res = await this.deliver(body, {
        "X-OpenTodo-Timestamp": "1760060001",
        "X-OpenTodo-Signature":
          "v1=a049099332920d6f2b44a294b46fc5260f87dfc36294f77069b5ab0058589b98",
      });
      expect(res.status).to.equal(200);
      expect(await res.json()).to.deep.equal({ result: "pong" });
      expect(this.scheduler.trigger.called).to.be.false;
    });

    for (const name of [
      "task.completed",
      "project.deleted",
      "import.completed",
    ]) {
      it(`triggers a sync for ${name}`, async function () {
        const res = await this.deliver(event(name));
        expect(res.status).to.equal(202);
        expect(await res.json()).to.deep.equal({ result: "started" });
        expect(this.scheduler.trigger.calledOnceWith("opentodo-webhook")).to.be
          .true;
      });
    }

    it("acknowledges other events without syncing", async function () {
      const res = await this.deliver(event("comment.created"));
      expect(res.status).to.equal(202);
      expect(await res.json()).to.deep.equal({ result: "ignored" });
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("uses the signed body's event, not the header", async function () {
      const res = await this.deliver(event("note.updated"), {
        "X-OpenTodo-Event": "task.created",
      });
      expect(await res.json()).to.deep.equal({ result: "ignored" });
    });

    it("accepts timestamps within five minutes either way", async function () {
      for (const offset of [-300, 300]) {
        const ts = NOW_SECONDS + offset;
        const body = event("task.updated");
        const res = await this.deliver(body, {
          "X-OpenTodo-Timestamp": String(ts),
          "X-OpenTodo-Signature": signOpenTodo(body, ts),
        });
        expect(res.status).to.equal(202);
      }
    });

    it("rejects stale and future timestamps, even when correctly signed", async function () {
      for (const offset of [-301, 301]) {
        const ts = NOW_SECONDS + offset;
        const body = event("task.updated");
        const res = await this.deliver(body, {
          "X-OpenTodo-Timestamp": String(ts),
          "X-OpenTodo-Signature": signOpenTodo(body, ts),
        });
        expect(res.status).to.equal(401);
      }
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects a timestamp that differs from the signed one", async function () {
      const body = event("task.updated");
      const res = await this.deliver(body, {
        "X-OpenTodo-Timestamp": String(NOW_SECONDS + 1),
      });
      expect(res.status).to.equal(401);
    });

    it("rejects missing or malformed headers", async function () {
      const body = event("task.updated");
      for (const headers of [
        { "X-OpenTodo-Signature": "" },
        { "X-OpenTodo-Timestamp": "" },
        { "X-OpenTodo-Timestamp": "1e9" },
        { "X-OpenTodo-Signature": signOpenTodo(body).slice(3) },
      ]) {
        const res = await this.deliver(body, headers);
        expect(res.status).to.equal(401);
      }
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("rejects a wrong secret and a tampered body", async function () {
      const body = event("task.updated");
      let res = await this.deliver(body, {
        "X-OpenTodo-Signature": signOpenTodo(body, NOW_SECONDS, "whsec_other"),
      });
      expect(res.status).to.equal(401);
      res = await this.deliver(event("task.deleted"), {
        "X-OpenTodo-Signature": signOpenTodo(body),
      });
      expect(res.status).to.equal(401);
      expect(this.scheduler.trigger.called).to.be.false;
      expect(this.logger.warns).to.have.length(2);
    });

    it("does not accept the bearer token instead of a signature", async function () {
      const res = await this.request("/webhooks/opentodo", {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}` },
        body: event("task.updated"),
      });
      expect(res.status).to.equal(401);
    });

    it("rejects signed bodies that aren't an event", async function () {
      for (const body of ["not json", "{}"]) {
        const res = await this.deliver(body);
        expect(res.status).to.equal(400);
      }
      expect(this.scheduler.trigger.called).to.be.false;
    });

    it("does not exist when no webhook secret is configured", async function () {
      this.server.closeAllConnections();
      await new Promise((resolve) => this.server.close(resolve));
      await this.start({ openTodoWebhookSecret: null });
      const res = await this.deliver(event("task.updated"));
      expect(res.status).to.equal(404);
    });
  });

  it("returns 404 for unknown paths", async function () {
    const res = await this.request("/nope");
    expect(res.status).to.equal(404);
  });

  it("ignores the query string when routing", async function () {
    const res = await this.request("/healthz?probe=1");
    expect(res.status).to.equal(200);
  });
});
