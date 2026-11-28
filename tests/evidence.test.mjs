/** Visual evidence: what e2e commands write is kept, screenshots can be attached, the report and dashboard show them. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { servable } from "../scripts/dashboard.mjs";
import { attach, collect, markdown, readArtifacts } from "../scripts/evidence.mjs";
import { verify } from "../scripts/verify.mjs";
import { project } from "./helpers.mjs";

let p;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");
beforeEach(() => {
  p = project();
  p.writeState({ phase: "verification" });
  fs.writeFileSync(path.join(p.state, "LOG.md"), "# Log\n");
});
afterEach(() => p.cleanup());

describe("evidence", () => {
  it("verify.mjs keeps the screenshots, videos and HTML report an e2e command writes — and not older files", () => {
    const old = path.join(p.root, "apps/web/test-results/old/before.png");
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.writeFileSync(old, PNG);
    const past = new Date(Date.now() - 3600_000);
    fs.utimesSync(old, past, past);
    const script = "const fs=require('fs');fs.mkdirSync('apps/web/test-results/login-chromium',{recursive:true});" +
      "fs.writeFileSync('apps/web/test-results/login-chromium/test-failed-1.png','x');fs.writeFileSync('apps/web/test-results/login-chromium/video.webm','x');" +
      "fs.mkdirSync('apps/web/playwright-report/data',{recursive:true});fs.writeFileSync('apps/web/playwright-report/index.html','<html></html>');" +
      "fs.writeFileSync('apps/web/playwright-report/data/a.png','x');fs.mkdirSync('node_modules/x/screenshots',{recursive:true});fs.writeFileSync('node_modules/x/screenshots/n.png','x')";
    fs.writeFileSync(path.join(p.state, "DONE.md"), `# Done criteria\n\n## Task-specific\n- [ ] D1 — e2e | verify: \`node -e "${script}"\` | attempts: 0\n`);
    const { results } = verify(p.state);
    assert.equal(results[0].record.exit, 0);
    const arts = readArtifacts(p.state);
    assert.deepEqual(arts.map((a) => a.kind).sort(), ["image", "report", "video"]);
    assert.ok(arts.every((a) => a.id === "D1" && a.source === "e2e" && a.file.startsWith("evidence/D1/")));
    assert.ok(!arts.some((a) => /before|n\.png/.test(a.file)), "old files and node_modules are left out");
    assert.ok(fs.existsSync(path.join(p.state, arts.find((a) => a.kind === "report").file)), "the report folder is copied whole");
    assert.equal(results[0].record.artifacts.length, 3);
  });

  it("attach copies a screenshot with its caption; markdown puts images inline by criterion", () => {
    const shot = path.join(p.root, "shot 1.png");
    fs.writeFileSync(shot, PNG);
    const r = attach(p.state, "d17", shot, { caption: "aircraft list at 375px" });
    assert.equal(r.id, "D17");
    assert.match(r.file, /^evidence\/D17\/.+\/shot-1\.png$/);
    assert.equal(attach(p.state, "D17", path.join(p.root, "missing.png")), null);
    const md = markdown(p.state);
    assert.match(md, /## Evidence\n\n### D17\n\n!\[aircraft list at 375px\]\(evidence\/D17\/.+shot-1\.png\)/);
  });

  it("the dashboard serves only files under evidence/ (and REPORT.md)", () => {
    const shot = path.join(p.root, "s.png");
    fs.writeFileSync(shot, PNG);
    const r = attach(p.state, "D1", shot);
    fs.writeFileSync(path.join(p.state, "REPORT.md"), "# Report\n");
    assert.ok(servable(p.state, r.file));
    assert.ok(servable(p.state, "REPORT.md"));
    assert.equal(servable(p.state, "STATE.md"), null);
    assert.equal(servable(p.state, "evidence/../STATE.md"), null);
    assert.equal(servable(p.state, "../../etc/passwd"), null);
    assert.equal(servable(p.state, "evidence/%2e%2e/STATE.md"), null);
  });

  it("evidence.collect: false turns the collection off", () => {
    p.write(".ai/long-run.yml", "evidence:\n  collect: false\n");
    fs.mkdirSync(path.join(p.root, "test-results"), { recursive: true });
    fs.writeFileSync(path.join(p.root, "test-results/a.png"), PNG);
    assert.deepEqual(collect(p.state, "D1", Date.now() - 10_000), []);
  });
});
