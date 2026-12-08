"use strict";

const sinon = require("sinon");

// Root hooks, loaded via .mocharc.json for every spec file.
exports.mochaHooks = {
  afterEach() {
    sinon.restore();
  },
};
