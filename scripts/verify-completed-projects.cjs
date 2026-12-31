// Run against a local dev server with Playwright available. API calls use a disposable SQLite database.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

async function verify() {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "ops-completion-"));
  const db = path.join(dir, "test.db");
  process.env.DATABASE_URL = "file:" + db.replaceAll("\\", "/");
  require("tsx/cjs");
  const { prisma } = require("../src/lib/prisma.ts");
  const { listProjects, updateProjectStatus } = require("../src/lib/projects.ts");
  let browser;
  try {
    const [main] = await prisma.$queryRawUnsafe("PRAGMA database_list");
    assert.equal(path.resolve(main.file).toLowerCase(), db.toLowerCase());
    const schema = execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.prisma", "--script"], { encoding: "utf8", timeout: 45000 });
    for (const sql of schema.split(";").map((sql) => sql.trim()).filter(Boolean)) await prisma.$executeRawUnsafe(sql);
    const year = new Date().getFullYear() - 1;
    const startDate = new Date(year, 2, 30);
    const designer = await prisma.designer.create({ data: { name: "Test Designer", role: "Designer" } });
    const designerIds = JSON.stringify([designer.id]);
    const base = { level: "B", division: "REFRIGERATION", requestType: "B2B", designerIds, isUnscheduled: false, allowReminder: false };
    const project = await prisma.project.create({ data: {
      ...base, name: "Retained Project", startDate, status: "WAITING_ALIGNMENT", scheduleStoppedAt: new Date(year, 3, 8),
      rounds: { create: { roundIndex: 1, level: "B", status: "IN_PROGRESS", startDate, designerIds } },
      proposals: { create: { roundIndex: 1, designerId: designer.id, proposalName: "Selected design", isSelected: true } }
    } });
    await prisma.project.create({ data: { ...base, name: "Legacy Project", status: "WAITING_FEEDBACK", startDate: new Date() } });
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true });
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(12000);
    const errors = [];
    let rejectFirstStatus = true;
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      try {
        if (url.pathname === "/api/bootstrap") {
          return await route.fulfill({ json: { projects: await listProjects(), designers: [designer], reminders: [], settings: {} } });
        }
        if (url.pathname === "/api/projects/" + project.id + "/status" && route.request().method() === "PATCH") {
          if (rejectFirstStatus) {
            rejectFirstStatus = false;
            return await route.fulfill({ status: 503, json: { error: "test" } });
          }
          return await route.fulfill({ json: await updateProjectStatus(project.id, route.request().postDataJSON().status) });
        }
        throw new Error("Unexpected request: " + url.pathname);
      } catch (e) {
        errors.push(String(e));
        await route.fulfill({ status: 500, json: { error: String(e) } });
      }
    });
    await page.goto("http://127.0.0.1:3000");
    await page.locator(".project-period-bar select").selectOption(String(year));
    await page.locator(".segmented").getByText("跟进", { exact: true }).click();
    await page.getByRole("button", { name: project.name, exact: true }).click();
    assert.equal(await page.locator('.status-picker option[value="WAITING_FEEDBACK"]').count(), 0);
    await page.locator(".status-picker").selectOption("COMPLETED");
    await page.getByRole("alert").filter({ hasText: "未能确认项目状态" }).waitFor();
    assert.equal(await page.locator(".status-picker").inputValue(), "WAITING_ALIGNMENT");
    await page.locator(".status-picker").selectOption("COMPLETED");
    await page.locator(".round-card .badge-COMPLETED").waitFor();
    await page.getByRole("button", { name: "编辑本轮" }).click();
    assert.equal(await page.getByLabel("本轮状态").inputValue(), "COMPLETED");
    assert.equal(await page.locator('.next-round-panel option[value="WAITING_FEEDBACK"]').count(), 0);
    await page.locator("nav").getByText(/项目汇总/).click();
    await page.getByRole("row").filter({ hasText: project.name }).getByText("已完成").waitFor();
    await page.locator(".segmented").getByText("已完成", { exact: true }).click();
    assert.equal(await page.locator("tbody tr").count(), 1);
    assert.equal(await page.locator(".segmented").getByText("待反馈").count(), 0);
    await page.locator("nav").getByText(/方案统计/).click();
    assert.equal(await page.locator(".proposal-period-bar select").first().inputValue(), String(year));
    const card = page.locator(".proposal-project-card").filter({ hasText: project.name });
    for (const period of ["Q1", "Q2", "全年"]) {
      await page.locator(".proposal-period-bar").getByRole("button", { name: period, exact: true }).click();
      await card.getByText("已完成", { exact: true }).waitFor();
      assert.equal(await card.count(), 1);
      assert.equal(await card.locator("input:checked").count(), 1);
    }
    assert.equal(await prisma.project.count(), 2);
    assert.equal(await prisma.projectProposal.count(), 1);
    assert.deepEqual(errors, []);
    console.log("PASS: completion retained in both lists, quarters, annual totals, and selected proposals.");
  } finally {
    await browser?.close();
    await prisma.$disconnect();
    fs.rmSync(db, { force: true });
    fs.rmdirSync(dir);
  }
}

verify().catch((e) => { console.error(e); process.exitCode = 1; });
