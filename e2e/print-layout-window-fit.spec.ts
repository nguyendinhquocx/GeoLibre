import { expect, test, type Locator, type Page } from "./test";
import { waitForMap } from "./helpers";

/**
 * The Print Layout composer has to fit the window it is opened in. Its
 * settings and its preview are two boxes of a fixed height, side by side from
 * the `md` breakpoint and stacked below it. Where the two did not fit, the
 * settings shrank to a strip (a phone, a narrow window) or the preview was
 * drawn over the export buttons (a low window). The composer scrolls instead.
 *
 * Heights, and what covers what, only exist in a real layout, so these run in
 * the browser and ask the page what a pointer would reach.
 */

/**
 * Brings each control of the dialog into view in turn and asks the page what
 * a pointer would hit at its top edge, its centre and its bottom edge.
 *
 * @returns The controls that are cut off or covered, named so that a failure
 *   says which ones.
 */
async function unreachableControls(dialog: Locator): Promise<string[]> {
  return dialog.evaluate((root) => {
    const missed: string[] = [];
    for (const control of root.querySelectorAll<HTMLElement>("input, select, textarea, button")) {
      // Skip non-interactive hidden inputs and aria-hidden helpers, while keeping
      // real controls in the check so responsive CSS hiding them still fails.
      if (
        (control instanceof HTMLInputElement && control.type === "hidden") ||
        control.closest("[aria-hidden='true']") !== null
      ) {
        continue;
      }
      control.scrollIntoView({ block: "center", inline: "nearest" });
      const box = control.getBoundingClientRect();
      const x = box.left + box.width / 2;
      // All three: a control seen through a strip lower than itself has a
      // centre a pointer can hit, and is still not one a person can use.
      const reached = [box.top + 1, box.top + box.height / 2, box.bottom - 1].every((y) => {
        const hit = document.elementFromPoint(x, y);
        // A checkbox is also reached through the label around it.
        return hit !== null && (control.contains(hit) || control.closest("label")?.contains(hit));
      });
      if (reached) continue;
      missed.push(
        control.getAttribute("aria-label") || control.id || control.textContent?.trim() || "?",
      );
    }
    return missed;
  });
}

/** Waits for the open composer to hold a captured map, which enables the exports. */
async function printLayoutDialog(page: Page): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: "Print layout" });
  await expect(dialog.getByRole("button", { name: "Export PDF", exact: true })).toBeEnabled({
    timeout: 30_000,
  });
  return dialog;
}

async function openFromProjectMenu(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: "Project", exact: true }).click();
  await page.getByRole("menuitem", { name: "Print layout…", exact: true }).click();
  return printLayoutDialog(page);
}

/** What every window has to allow: change any setting, see the page, and reach Export PDF. */
async function expectUsable(dialog: Locator): Promise<void> {
  // Polled: the layout settles a moment after the dialog opens.
  await expect.poll(() => unreachableControls(dialog)).toEqual([]);

  // A setting far down the list, then the field it adds below itself.
  await dialog.getByRole("checkbox", { name: "Colorbar", exact: true }).check();
  const label = dialog.getByRole("textbox", { name: "Label", exact: true });
  await label.click();
  await label.fill("Elevation (m)");
  await expect(label).toHaveValue("Elevation (m)");

  // The whole page at once. Centred, since a scroll that only just brings it
  // into view can leave a fraction of a pixel behind the edge.
  const preview = dialog.locator("canvas");
  await preview.evaluate((canvas) => canvas.scrollIntoView({ block: "center" }));
  await expect(preview).toBeInViewport({ ratio: 1 });

  await dialog.getByRole("button", { name: "Export PDF", exact: true }).click({ trial: true });
}

for (const { name, width, height } of [
  { name: "narrow", width: 390, height: 844 },
  // Wide enough for the two columns, too low for them.
  { name: "low", width: 844, height: 390 },
]) {
  test(`every Print Layout control can be reached in a ${name} window`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await waitForMap(page);
    await expectUsable(await openFromProjectMenu(page));
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("every Print Layout control can be reached in the bottom sheet", async ({ page }) => {
    await waitForMap(page);
    await expect(page.locator("html")).toHaveAttribute("data-touch-ui", "true");
    // The phone's More menu does not list the composer; the command search does.
    await page.getByRole("button", { name: "Search commands", exact: true }).tap();
    await page.getByRole("combobox").fill("Print layout");
    await page.getByRole("option", { name: /^Print layout/ }).tap();
    await expectUsable(await printLayoutDialog(page));
  });
});

test("a Print Layout sized with its corner grip fits a window made narrow", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await waitForMap(page);
  const dialog = await openFromProjectMenu(page);
  const width = async () => (await dialog.boundingBox())!.width;

  const grip = dialog.getByRole("separator", { name: "Resize dialog", exact: true });
  const corner = (await grip.boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + 70, corner.y + 30, { steps: 5 });
  await page.mouse.up();
  // Default max-w-5xl is 1024 px. Dragging 70 px right adds 70 px on each side
  // of the centred dialog, so the width passes 1100.
  await expect.poll(width).toBeGreaterThan(1100);

  // One column, and no grip to make the dialog smaller with.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect
    .poll(
      async () => {
        const box = (await dialog.boundingBox())!;
        return Math.min(box.x, 700 - box.x - box.width);
      },
      { message: "room between the dialog and the nearer side of the window" },
    )
    .toBeGreaterThanOrEqual(0);
  await expect.poll(() => unreachableControls(dialog)).toEqual([]);

  // The size was set aside, not dropped.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(width).toBeGreaterThan(1100);
});
