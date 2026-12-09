"use strict";

const expect = require("chai").expect;
const axios = require("axios");
const MockAdapter = require("axios-mock-adapter");
const OpenTodo = require("../opentodo");
const LoggerStub = require("./support/loggerStub");

describe("OpenTodo client", function () {
  beforeEach(function () {
    const instance = axios.create();
    this.mock = new MockAdapter(instance);
    this.openTodo = new OpenTodo(instance, new LoggerStub());
  });

  describe("from()", function () {
    it("targets the v1 API with a bearer token and a timeout", function () {
      const client = OpenTodo.from("https://todo.example.com/", "ot_secret");
      const { defaults } = client.axios;
      expect(defaults.baseURL).to.equal("https://todo.example.com/api/v1");
      expect(defaults.headers.Authorization).to.equal("Bearer ot_secret");
      expect(defaults.timeout).to.equal(60 * 1000);
    });
  });

  describe("listTasks()", function () {
    it("returns all tasks", async function () {
      this.mock.onGet("/tasks").reply(200, { tasks: [{ id: "a" }] });
      expect(await this.openTodo.listTasks()).to.deep.equal([{ id: "a" }]);
    });

    it("passes include_deleted and completed_after", async function () {
      this.mock
        .onGet("/tasks", {
          params: { include_deleted: "true", completed_after: 1234 },
        })
        .reply(200, { tasks: [{ id: "b" }] });
      const tasks = await this.openTodo.listTasks({
        includeDeleted: true,
        completedAfter: 1234,
      });
      expect(tasks).to.deep.equal([{ id: "b" }]);
    });

    it("reports API errors with the status code and error code", async function () {
      this.mock.onGet("/tasks").reply(403, {
        error: { code: "insufficient_scope", message: "nope" },
      });
      let error;
      try {
        await this.openTodo.listTasks();
      } catch (e) {
        error = e;
      }
      expect(error.statusCode).to.equal(403);
      expect(error.message).to.equal(
        "OpenTodo GET /tasks failed: 403 insufficient_scope",
      );
    });
  });

  describe("getTask()", function () {
    it("returns the task", async function () {
      this.mock.onGet("/tasks/a").reply(200, { id: "a", title: "A" });
      expect(await this.openTodo.getTask("a")).to.deep.equal({
        id: "a",
        title: "A",
      });
    });

    it("unwraps a { task } response", async function () {
      this.mock.onGet("/tasks/a").reply(200, { task: { id: "a" } });
      expect(await this.openTodo.getTask("a")).to.deep.equal({ id: "a" });
    });

    it("returns null for a task that doesn't exist", async function () {
      this.mock.onGet("/tasks/a").reply(404, { error: { code: "not_found" } });
      expect(await this.openTodo.getTask("a")).to.be.null;
    });

    it("throws other errors", async function () {
      this.mock.onGet("/tasks/a").reply(500);
      let error;
      try {
        await this.openTodo.getTask("a");
      } catch (e) {
        error = e;
      }
      expect(error.statusCode).to.equal(500);
    });
  });

  describe("listProjects()", function () {
    it("returns projects, optionally including deleted ones", async function () {
      this.mock
        .onGet("/projects", { params: { include_deleted: "true" } })
        .reply(200, { projects: [{ id: "p" }] });
      expect(
        await this.openTodo.listProjects({ includeDeleted: true }),
      ).to.deep.equal([{ id: "p" }]);
    });
  });
});
