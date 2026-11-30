/** Visual evidence: what e2e commands write is kept, screenshots can be attached, the report and dashboard show them. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { servable } from "../scripts/dashboard.mjs";
import { appendix, attach, collect, curated, embed, markdown, readArtifacts, refreshText } from "../scripts/evidence.mjs";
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

  it("attach copies a screenshot with its caption; the screenshots go full size in an appendix", () => {
    const shot = path.join(p.root, "shot 1.png");
    fs.writeFileSync(shot, PNG);
    const r = attach(p.state, "d17", shot, { caption: "aircraft list at 375px" });
    assert.equal(r.id, "D17");
    assert.match(r.file, /^evidence\/D17\/.+\/shot-1\.png$/);
    assert.equal(attach(p.state, "D17", path.join(p.root, "missing.png")), null);
    assert.match(markdown(p.state), /## Evidence\n\n- \*\*D17\*\* — 1 screenshot\(s\)/);
    assert.match(appendix(p.state), /## Appendix — screenshots\n\n### D17 · 1\/1 — aircraft list at 375px\n\n!\[D17 — aircraft list at 375px\]\(evidence\/D17\/.+shot-1\.png\)/);
  });

  it("a long file name keeps its extension (and so stays an image)", () => {
    const long = path.join(p.root, `vendas-por-produto-sem-custo-desktop-${"1ba7683a23".repeat(4)}.png`);
    fs.writeFileSync(long, PNG);
    const r = attach(p.state, "D24", long);
    assert.equal(r.kind, "image");
    assert.match(r.file, /\.png$/);
    assert.ok(path.basename(r.file).length <= 80);
  });

  it("curated keeps only the latest e2e run of a criterion, manual attaches, and one copy of identical files", () => {
    const a = path.join(p.root, "a.png");
    const b = path.join(p.root, "b-0123456789012345678901234567890123456789.png");
    fs.writeFileSync(a, PNG);
    fs.writeFileSync(b, PNG);
    attach(p.state, "D1", a, { source: "e2e", stamp: "2026-01-01-10-00-00" });
    attach(p.state, "D1", a, { source: "e2e", stamp: "2026-01-02-10-00-00" });
    attach(p.state, "D1", b, { source: "e2e", stamp: "2026-01-02-10-00-00" });
    attach(p.state, "D1", a, { source: "manual", stamp: "2026-01-01-09-00-00" });
    const kept = curated(p.state);
    assert.equal(readArtifacts(p.state).length, 4);
    assert.equal(kept.length, 1, "older run dropped, duplicates merged");
    assert.match(kept[0].file, /2026-01-0[12]-.*\/a\.png$/);
  });

  it("refreshText rewrites Evidence + appendix and keeps the rest; embed inlines the images", () => {
    attach(p.state, "D2", path.join(p.root, "x.png"));
    fs.writeFileSync(path.join(p.root, "x.png"), PNG);
    attach(p.state, "D2", path.join(p.root, "x.png"), { caption: "home" });
    const old = "# Report\n\n**Status: DONE** — my summary\n\n## Evidence\n\n### D2\n\n![old](evidence/x.png)\n\n## Integrity\n\nok\n";
    const t = refreshText(p.state, old);
    assert.match(t, /my summary/);
    assert.ok(!t.includes("![old]"));
    assert.ok(t.indexOf("## Integrity") < t.indexOf("## Appendix"), "the appendix is last");
    assert.equal(refreshText(p.state, t), t, "idempotent");
    assert.match(embed(p.state, t), /!\[D2 — home\]\(data:image\/png;base64,/);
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
