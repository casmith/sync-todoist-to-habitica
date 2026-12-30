"use strict";

const expect = require("chai").expect;
const LoggerStub = require("./support/loggerStub");
const axios = require("axios");
const MockAdapter = require("axios-mock-adapter");

describe("todoist", function () {
  beforeEach(function () {
    const Todoist = require("../todoist");
    this.axios = new MockAdapter(axios);
    this.todoist = new Todoist(this.axios.axiosInstance);
  });

  describe("createTask()", function () {
    it("should call the todoist api to create a task", function () {
      this.axios.onPost("/tasks").reply(200, {
        comment_count: 0,
        completed: false,
        content: "Buy Milk",
        description: "",
        due: {
          date: "2016-09-01",
          datetime: "2016-09-01T11:00:00Z",
          recurring: false,
          string: "2017-07-01 12:00",
          timezone: "Europe/Lisbon",
        },
        id: 2995104339,
        order: 1,
        priority: 4,
        project_id: 2203306141,
        section_id: 7025,
        parent_id: 2995104589,
        url: "https://todoist.com/showTask?id=2995104339",
      });
      const item = {
        content: "Buy Milk",
        due_string: "tomorrow at 12:00",
        due_lang: "en",
        priority: 4,
      };
      return this.todoist.createTask(item).then((response) => {
        expect(response.data.content).to.equal("Buy Milk");
      });
    });
  });

  describe("listProjects()", function () {
    it("unwraps the paginated results array from the v1 API", function () {
      this.axios.onGet("/projects").reply(200, {
        results: [
          { id: "1", name: "Inbox" },
          { id: "2", name: "Work" },
        ],
        next_cursor: null,
      });
      return this.todoist.listProjects().then((projects) => {
        expect(projects).to.be.an("array").with.lengthOf(2);
        expect(projects[0].name).to.equal("Inbox");
      });
    });
  });

  describe("listTasks()", function () {
    it("returns results from a single page when next_cursor is null", function () {
      this.axios.onGet("/tasks").reply(200, {
        results: [{ id: "1" }, { id: "2" }],
        next_cursor: null,
      });
      return this.todoist.listTasks().then((tasks) => {
        expect(tasks).to.be.an("array").with.lengthOf(2);
        expect(tasks[0].id).to.equal("1");
      });
    });

    it("follows next_cursor across multiple pages", function () {
      this.axios
        .onGet("/tasks")
        .replyOnce(200, {
          results: [{ id: "1" }, { id: "2" }],
          next_cursor: "abc",
        })
        .onGet("/tasks")
        .replyOnce(200, {
          results: [{ id: "3" }],
          next_cursor: null,
        });
      return this.todoist.listTasks().then((tasks) => {
        expect(tasks).to.be.an("array").with.lengthOf(3);
        expect(tasks.map((t) => t.id)).to.deep.equal(["1", "2", "3"]);
      });
    });

    it("propagates errors mid-pagination so callers do not see partial data", function () {
      this.axios
        .onGet("/tasks")
        .replyOnce(200, {
          results: [{ id: "1" }],
          next_cursor: "abc",
        })
        .onGet("/tasks")
        .replyOnce(500, { error: "boom" });
      return this.todoist.listTasks().then(
        () => {
          throw new Error("expected listTasks to reject");
        },
        (err) => {
          expect(err).to.be.an("error");
          expect(err.statusCode).to.equal(500);
        },
      );
    });
  });

  describe("URL handling", function () {
    it("uses relative paths for deleteTask()", function () {
      this.axios.onDelete("/tasks/42").reply(204);
      return this.todoist.deleteTask("42").then((response) => {
        expect(response.status).to.equal(204);
      });
    });

    it("uses relative paths for getTask()", function () {
      this.axios.onGet("/tasks/42").reply(200, { id: "42" });
      return this.todoist.getTask("42").then((task) => {
        expect(task.id).to.equal("42");
      });
    });

    it("uses relative paths for sync()", function () {
      let seenUrl = null;
      this.axios.onPost("/sync").reply((config) => {
        seenUrl = config.url;
        return [200, { sync_token: "new" }];
      });
      return this.todoist.sync("old").then((data) => {
        expect(seenUrl).to.equal("/sync");
        expect(data.sync_token).to.equal("new");
      });
    });

    it("configures the API base URL in from()", function () {
      const todoist = this.todoist.constructor.from("token");
      expect(todoist.axios.defaults.baseURL).to.equal(
        "https://api.todoist.com/api/v1",
      );
      expect(todoist.axios.defaults.headers.Authorization).to.equal(
        "Bearer token",
      );
    });
  });

  describe("_requestError()", function () {
    it("should include statusCode when response is present", function () {
      const err = {
        config: { method: "get", url: "/api/v1/tasks" },
        response: { status: 502, statusText: "Bad Gateway" },
      };
      const result = this.todoist._requestError(err);
      expect(result).to.be.an("error");
      expect(result.message).to.equal(
        "GET /api/v1/tasks failed: 502 Bad Gateway",
      );
      expect(result.statusCode).to.equal(502);
    });

    it("should not set statusCode when no response is present", function () {
      const err = {
        config: { method: "post", url: "/api/v1/sync" },
        message: "ECONNREFUSED",
      };
      const result = this.todoist._requestError(err);
      expect(result).to.be.an("error");
      expect(result.message).to.equal("POST /api/v1/sync failed: ECONNREFUSED");
      expect(result.statusCode).to.be.undefined;
    });
  });

  describe("#calculateFrequency()", function () {
    it('is given "every day"', function () {
      expect(this.todoist.calculateFrequency("every day")).to.deep.equal({
        frequency: "daily",
      });
    });
    it('is given "every morning"', function () {
      expect(this.todoist.calculateFrequency("every morning")).to.deep.equal({
        frequency: "daily",
      });
    });
    it('is given "every evening"', function () {
      expect(this.todoist.calculateFrequency("every evening")).to.deep.equal({
        frequency: "daily",
      });
    });
    it('is given "every weekday"', function () {
      expect(this.todoist.calculateFrequency("every weekday")).to.deep.equal({
        frequency: "weekly",
        repeat: {
          su: false,
          m: true,
          t: true,
          w: true,
          th: true,
          f: true,
          s: false,
        },
      });
    });
    it('is given "every week"', function () {
      expect(this.todoist.calculateFrequency("every week")).to.deep.equal({
        frequency: "weekly",
      });
    });
    it('is given "weekly"', function () {
      expect(this.todoist.calculateFrequency("weekly")).to.deep.equal({
        frequency: "weekly",
      });
    });
    it('is given "every month"', function () {
      expect(this.todoist.calculateFrequency("every month")).to.deep.equal({
        frequency: "monthly",
      });
    });
    it('is given "monthly"', function () {
      expect(this.todoist.calculateFrequency("monthly")).to.deep.equal({
        frequency: "monthly",
      });
    });

    it('is given "every year"', function () {
      expect(this.todoist.calculateFrequency("every year")).to.deep.equal({
        frequency: "yearly",
      });
    });
    it('is given "yearly"', function () {
      expect(this.todoist.calculateFrequency("yearly")).to.deep.equal({
        frequency: "yearly",
      });
    });

    it('is given "every monday, friday"', function () {
      expect(
        this.todoist.calculateFrequency("every monday, friday"),
      ).to.deep.equal({
        frequency: "weekly",
        repeat: {
          su: false,
          m: true,
          t: false,
          w: false,
          th: false,
          f: true,
          s: false,
        },
      });
    });
    it('is given "every 3 days"', function () {
      expect(this.todoist.calculateFrequency("every 3 days")).to.deep.equal({
        frequency: "daily",
        everyX: 3,
      });
    });
    it('is given "every 3rd friday"', function () {
      expect(this.todoist.calculateFrequency("every 3rd friday")).to.deep.equal(
        {
          frequency: "weekly",
          everyX: 3,
          repeat: {
            su: false,
            m: false,
            t: false,
            w: false,
            th: false,
            f: true,
            s: false,
          },
        },
      );
    });
    it('is given "every 27th"', function () {
      expect(this.todoist.calculateFrequency("every 27th")).to.deep.equal({
        frequency: "monthly",
        daysOfMonth: [27],
      });
    });
    it('is given "every jan 27th"', function () {
      expect(this.todoist.calculateFrequency("every jan 27th")).to.deep.equal({
        frequency: "yearly",
      });
    });
    it('is given "every other monday"', function () {
      expect(
        this.todoist.calculateFrequency("every other monday"),
      ).to.deep.equal({
        frequency: "weekly",
        everyX: 2,
        repeat: {
          su: false,
          m: true,
          t: false,
          w: false,
          th: false,
          f: false,
          s: false,
        },
      });
    });
  });
});

describe("Todoist.from()", function () {
  it("sets a request timeout so a sync can't hang forever", function () {
    const Todoist = require("../todoist");
    const todoist = Todoist.from("token", new LoggerStub());
    expect(todoist.axios.defaults.timeout).to.equal(60 * 1000);
  });
});
