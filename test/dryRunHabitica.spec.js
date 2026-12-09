"use strict";

const expect = require("chai").expect;
const sinon = require("sinon");
const LoggerStub = require("./support/loggerStub");
const dryRunHabitica = require("../dryRunHabitica");
const Habitica = require("../habitica");

describe("dryRunHabitica", function () {
  beforeEach(function () {
    this.habitica = {
      listTasks: sinon.stub().resolves([{ _id: "t" }]),
      createTask: sinon.stub().resolves(),
      scoreTask: sinon.stub().resolves(),
    };
    this.logger = new LoggerStub();
    this.dryRun = dryRunHabitica(this.habitica, this.logger);
  });

  it("passes reads through", async function () {
    expect(await this.dryRun.listTasks("todos")).to.deep.equal([{ _id: "t" }]);
    expect(this.habitica.listTasks.calledWith("todos")).to.be.true;
  });

  it("logs writes instead of making them", async function () {
    const created = await this.dryRun.createTask({ text: "New" });
    await this.dryRun.scoreTask("abc");
    expect(this.habitica.createTask.called).to.be.false;
    expect(this.habitica.scoreTask.called).to.be.false;
    expect(created).to.deep.equal({ data: { text: "New" } });
    expect(this.logger.infos).to.deep.equal([
      "[DRY RUN] would call habitica.createTask({ text: 'New' })",
      "[DRY RUN] would call habitica.scoreTask('abc')",
    ]);
  });

  it("covers every Habitica method that writes", function () {
    const writes = Object.getOwnPropertyNames(Habitica.prototype).filter((m) =>
      /^(create|update|delete|score)/.test(m),
    );
    expect([...dryRunHabitica.WRITE_METHODS]).to.have.members(writes);
  });
});
