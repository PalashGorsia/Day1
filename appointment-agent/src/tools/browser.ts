import { chromium, type Browser, type Page } from "playwright";

const INTERACTIVE = "a, button, input, select, textarea, [role=button], [role=link], [role=option], [role=tab], [role=combobox], [role=checkbox], [role=radio], [onclick]";

export class BrowserSession {
  private browser?: Browser;
  private page?: Page;

  private async ensure(): Promise<Page> {
    if (!this.page) {
      this.browser = await chromium.launch({ headless: process.env.HEADLESS === "true" });
      const context = await this.browser.newContext({ viewport: { width: 1280, height: 900 } });
      this.page = await context.newPage();
    }
    return this.page;
  }

  async goto(url: string): Promise<string> {
    const page = await this.ensure();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    return this.snapshot();
  }

  async snapshot(): Promise<string> {
    const page = await this.ensure();
    const result = await page.evaluate((selector) => {
      document.querySelectorAll("[data-agent-id]").forEach((el) => el.removeAttribute("data-agent-id"));
      const visible = (el: Element) => {
        const rect = (el as HTMLElement).getBoundingClientRect();
        const style = getComputedStyle(el);
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      };
      const elements = Array.from(document.querySelectorAll(selector)).filter(visible).slice(0, 150);
      const lines = elements.map((el, i) => {
        el.setAttribute("data-agent-id", String(i));
        const tag = el.tagName.toLowerCase();
        const input = el as HTMLInputElement;
        const label =
          el.getAttribute("aria-label") ||
          (input.labels && input.labels[0]?.innerText) ||
          el.getAttribute("placeholder") ||
          (el as HTMLElement).innerText ||
          el.getAttribute("name") ||
          el.getAttribute("title") ||
          "";
        const type = input.type ? `:${input.type}` : "";
        const value = tag === "input" || tag === "textarea" || tag === "select" ? ` value="${(input.value || "").slice(0, 40)}"` : "";
        return `[${i}] ${tag}${type} "${label.replace(/\s+/g, " ").trim().slice(0, 80)}"${value}`;
      });
      return { title: document.title, url: location.href, text: document.body.innerText.replace(/\n{3,}/g, "\n\n").slice(0, 3500), lines };
    }, INTERACTIVE);
    return `URL: ${result.url}\nTITLE: ${result.title}\n\nPAGE TEXT:\n${result.text}\n\nINTERACTIVE ELEMENTS:\n${result.lines.join("\n")}`;
  }

  private async locate(id: number) {
    const page = await this.ensure();
    const locator = page.locator(`[data-agent-id="${id}"]`);
    if ((await locator.count()) === 0) throw new Error(`No element with id ${id}. Call snapshot to refresh ids.`);
    return locator;
  }

  async click(id: number): Promise<string> {
    const locator = await this.locate(id);
    await locator.click({ timeout: 10000 });
    const page = await this.ensure();
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await page.waitForTimeout(800);
    return this.snapshot();
  }

  async fill(id: number, text: string): Promise<string> {
    const locator = await this.locate(id);
    await locator.fill(text, { timeout: 10000 });
    return `Filled element ${id}.`;
  }

  async select(id: number, option: string): Promise<string> {
    const locator = await this.locate(id);
    await locator.selectOption({ label: option }, { timeout: 10000 }).catch(() => locator.selectOption(option, { timeout: 10000 }));
    return `Selected "${option}" in element ${id}.`;
  }

  async press(key: string): Promise<string> {
    const page = await this.ensure();
    await page.keyboard.press(key);
    await page.waitForTimeout(500);
    return this.snapshot();
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }
}
