// `npm run coverage`. The mocks exist only for tests.
module.exports = {
  skipFiles: ["mocks/"],
  istanbulReporter: ["text", "lcov", "json-summary"],
  // Coverage compiles without the optimizer, and a deposit has too many fields for the stack then ("Stack too deep").
  configureYulOptimizer: true,
};
