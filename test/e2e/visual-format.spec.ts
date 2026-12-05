/**
 * Notion's inline-formatting shortcuts must act on Vimtion's visual selection.
 *
 * They use Cmd on macOS and Ctrl on Windows/Linux. The visual reducers used
 * to treat every Ctrl combination as a bare Vim key (Ctrl+B ran `b`, moving
 * the cursor back a word) and stopped the event, so Notion never saw the
 * shortcut and the selected text stayed plain.
 */
import { test, expect } from "../fixtures";
import type { Page } from "@playwright/test";
import { pressKeys, getVimState, waitForVimStateReady } from "../helpers";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function notion(method: string, path: string, body?: unknown) {
  const res = await fetch(`https://api.notion.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.NOTION_API_KEY}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Notion API ${res.status}: ${await res.text()}`);
  return res.json();
}

const text = (t: string) => [{ type: "text", text: { content: t } }];
const para = (t: string) => ({
  object: "block",
  type: "paragraph",
  paragraph: { rich_text: text(t) },
});

const created: string[] = [];

test.afterAll(async () => {
  await Promise.all(
    created.map((id) =>
      notion("PATCH", `/v1/pages/${id}`, { archived: true }).catch(() => {}),
    ),
  );
});

/** A fresh page holding `children`, opened, cursor on the first block. */
async function openFreshPage(page: Page, children: unknown[]) {
  const p = await notion("POST", "/v1/pages", {
    parent: { page_id: process.env.NOTION_PARENT_PAGE_ID },
    properties: { title: { title: text("Visual format") } },
    children,
  });
  created.push(p.id);
  await page.goto(p.url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-content-editable-leaf="true"]', {
    timeout: 30_000,
  });
  await page.waitForTimeout(1500);
  await waitForVimStateReady(page, 10_000);
  // Title -> first block.
  await pressKeys(page, "j");
  await page.waitForTimeout(200);
}

/** Text of the bold spans inside the paragraph with `line`. */
const boldParts = (page: Page, line: string) =>
  page.evaluate((wanted) => {
    const leaf = Array.from(
      document.querySelectorAll<HTMLElement>('[data-content-editable-leaf="true"]'),
    ).find((e) => e.textContent === wanted);
    if (!leaf) return [];
    return Array.from(leaf.querySelectorAll<HTMLElement>("span"))
      .filter((s) => Number(getComputedStyle(s).fontWeight) >= 600)
      .map((s) => s.textContent ?? "");
  }, line);

test.describe("visual mode + Notion formatting", () => {
  test("Ctrl/Cmd+B bolds the visual selection instead of running b", async ({
    extensionPage: page,
  }) => {
    await openFreshPage(page, [para("alpha beta gamma"), para("end")]);

    // Select the word "beta" in character-wise visual mode.
    await pressKeys(page, "w", "v", "i", "w");
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      "beta",
    );

    await page.keyboard.press(`${MOD}+b`);
    await page.waitForTimeout(800);

    expect(await boldParts(page, "alpha beta gamma")).toContain("beta");
    // The shortcut went to Notion, so it must not have been replayed as `b`.
    expect((await getVimState(page)).mode).toBe("visual");
  });
});
