"use strict";
const { createAdapter } = require("./_lib/adapter");
module.exports.handler = createAdapter(require("../../api/report-detail"));
