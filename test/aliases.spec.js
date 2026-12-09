"use strict";

const expect = require("chai").expect;
const {
  isTodoistAlias,
  isOpenTodoAlias,
  openTodoAlias,
} = require("../aliases");

describe("aliases", function () {
  describe("isTodoistAlias()", function () {
    it("accepts current and legacy Todoist IDs", function () {
      expect(isTodoistAlias("6f92FmPq24QVvmQf")).to.be.true;
      expect(isTodoistAlias("9680612783")).to.be.true;
      expect(isTodoistAlias(9680612783)).to.be.true;
    });

    it("rejects OpenTodo aliases, hand-set aliases and missing aliases", function () {
      expect(isTodoistAlias("ot-0193a3c2-7b1e-7c4d-9f2a-5e6b7c8d9e0f")).to.be
        .false;
      expect(isTodoistAlias("morning-run")).to.be.false;
      expect(isTodoistAlias("my_task")).to.be.false;
      expect(isTodoistAlias("")).to.be.false;
      expect(isTodoistAlias(undefined)).to.be.false;
      expect(isTodoistAlias(null)).to.be.false;
    });
  });

  describe("openTodoAlias()", function () {
    it("prefixes the OpenTodo task ID", function () {
      const alias = openTodoAlias("0193a3c2-7b1e-7c4d-9f2a-5e6b7c8d9e0f");
      expect(alias).to.equal("ot-0193a3c2-7b1e-7c4d-9f2a-5e6b7c8d9e0f");
      expect(isOpenTodoAlias(alias)).to.be.true;
      expect(isTodoistAlias(alias)).to.be.false;
    });
  });

  describe("isOpenTodoAlias()", function () {
    it("rejects other aliases", function () {
      expect(isOpenTodoAlias("6f92FmPq24QVvmQf")).to.be.false;
      expect(isOpenTodoAlias("ot-")).to.be.false;
      expect(isOpenTodoAlias("morning-run")).to.be.false;
      expect(isOpenTodoAlias(undefined)).to.be.false;
    });
  });
});
