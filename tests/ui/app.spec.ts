import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("opens the sample, changes the box, and downloads and reloads it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#scan-info")).toContainText("chicken.stl");
  await expect(page.locator("#warnings li")).toHaveCount(0);

  const kerfHelp = page.locator("#kerf-help");
  await expect(kerfHelp).toBeHidden();
  await page.click("#kerf-help-button");
  await expect(kerfHelp).toBeVisible();
  await page.click("#kerf-help-button");
  await expect(kerfHelp).toBeHidden();

  await page.click('button[data-sides="4"]');
  await expect(page.locator("#status")).toContainText("4 walls");

  await page.click('button[data-view="parts"]');
  await expect(page.locator("#parts-preview svg")).toBeVisible();

  await page.fill("#bedWidth", "60");
  await page.fill("#bedHeight", "60");
  await expect(page.locator("#warnings li").first()).toContainText("60 × 60 mm");
  await page.check("#splitParts");
  await expect(page.locator("#warnings li")).toHaveCount(0);
  await expect(page.locator("#split-note")).toBeVisible();

  const svgDownload = page.waitForEvent("download");
  await page.click("#download-svg-button");
  expect((await svgDownload).suggestedFilename()).toBe("chicken-box.svg");

  const projectDownload = page.waitForEvent("download");
  await page.click("#save-project-button");
  const project = await projectDownload;

  await page.click('button[data-sides="8"]');
  await expect(page.locator("#sides-value")).toHaveText("8");
  await page.setInputFiles("#project-input", {
    name: "project.json",
    mimeType: "application/json",
    buffer: await readFile(await project.path()),
  });
  await expect(page.locator("#status")).toContainText("4 walls");

  await page.fill("#xyTolerance", "5");
  await page.fill("#materialThickness", "4");
  await page.click("#sample-button");
  await expect(page.locator("#xyTolerance")).toHaveValue("2");
  await expect(page.locator("#materialThickness")).toHaveValue("4");
  await page.click("#reset-settings-button");
  await expect(page.locator("#materialThickness")).toHaveValue("3");
});
