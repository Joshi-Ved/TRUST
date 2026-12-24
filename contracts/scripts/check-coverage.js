// Fails when contract coverage is below the minimum. solidity-coverage has no threshold of its own.
const MINIMUM = 80;
const { total } = require("../coverage/coverage-summary.json");
const low = ["lines", "statements", "functions", "branches"].filter((k) => total[k].pct < MINIMUM);
for (const k of low) console.error(`Coverage of ${k} is ${total[k].pct}%, below ${MINIMUM}%.`);
process.exit(low.length ? 1 : 0);
