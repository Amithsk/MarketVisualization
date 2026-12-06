const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

for (const ext of [".ts", ".tsx"]) require.extensions[ext] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { IndependentPlan } = require("../components/replay/ReplayCoachPanel.tsx");
const cases = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "replay-coach-full-session-display.json"), "utf8"));
const render = result => renderToStaticMarkup(React.createElement(IndependentPlan, { result, onEvidenceTime() {} }));
const report = [];
const check = (name, expected, fn) => { try { const observed = fn(); report.push({ name, status: "PASS", expected, observed }); } catch (error) { report.push({ name, status: "FAIL", expected, observed: error.message }); } };

check("signals-not-assessed display", "Signals found but not evaluated; no rejection, qualification, selected direction, or hypothetical exit.", () => {
  const html = render(cases.signals_not_assessed);
  assert.match(html, /Signals detected; no trade plan assessed/); assert.match(html, /NOT ASSESSED/);
  assert.doesNotMatch(html, /Qualifying setup selected|No qualifying trade|Hypothetical replay exit|<td>Entry /);
  return "neutral signals-only message, NOT ASSESSED setup, and no simulated exit";
});
check("insufficient-evidence contrast", "Missing evidence is distinct from a signal-only or assessed-but-not-qualified result.", () => {
  const html = render(cases.insufficient_evidence);
  assert.match(html, /Insufficient evidence/); assert.match(html, /Other setups were not evaluated/);
  assert.doesNotMatch(html, /Signals detected; no trade plan assessed|No qualifying trade/);
  return "insufficient-evidence message and not-evaluated explanation";
});
check("assessed-not-qualified contrast", "An assessed but non-qualifying result says no qualifying trade, distinct from insufficient evidence and signal-only.", () => {
  const html = render(cases.assessed_not_qualified);
  assert.match(html, /No qualifying trade among the setups assessed/); assert.match(html, /REJECTED/);
  assert.doesNotMatch(html, /Insufficient evidence|Signals detected; no trade plan assessed|Hypothetical replay exit/);
  return "assessed non-qualification message and REJECTED assessment";
});
report.push({ name: "production best-plan qualification", status: "NOT IMPLEMENTED", expected: "A separately approved plan qualification implementation.", observed: "This display-only eval does not generate or qualify a best plan." });
for (const item of report) console.log(`${item.status}: ${item.name}\n  expected: ${item.expected}\n  observed: ${item.observed}`);
const failures = report.filter(item => item.status === "FAIL");
if (failures.length) process.exitCode = 1;
