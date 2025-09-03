import fs from "node:fs";
import puppeteer from "puppeteer-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import { PendingXHR } from "pending-xhr-puppeteer";
import yaml from "yaml";

// Add stealth plugin to avoid detection
puppeteer.use(StealthPlugin());

import { formatDate, formattedUserAgent } from "./formatters.js";
import Downloader from "./downloader.js";
import sleep from "./sleep.js";

const defaultConfig = yaml.parse(fs.readFileSync("./fixtures/defaults.yml", "utf8"));
const selectors = yaml.parse(fs.readFileSync("./fixtures/selectors.yml", "utf8"));

export default class LegacyWebsiteHandler {
  constructor(config = {}) {
    this.browser = null;
    this.config = { ...defaultConfig, ...config };
    this.page = null;
    this.downloader = new Downloader("decisions");
    this.pendingXHR = null;
  }

  async start(startUrl) {
    this.browser = await puppeteer.launch(this.config.browserOptions);
    this.page = (await this.browser.pages())[0] || (await this.browser.newPage());

    await this.setupPage(this.page);
    // await this.setupPageRequests(this.page);
    await this.downloader.initialize(this.page);

    // Set up dialog handler BEFORE navigation
    this.page.on("dialog", async (dialog) => {
      console.log(`Dialog detected: ${dialog.message()}`);
      if (dialog.type() === "confirm" && dialog.message().includes(selectors.descisionDownloadDialog)) {
        await sleep(1000);
        await dialog.accept();
      }
    });

    await this.page.goto(startUrl, {
      waitUntil: "networkidle0",
      timeout: this.config.timeouts.navigation
    });
  }

  async setupPage(page) {
    // await page.setCacheEnabled(true);
    await page.setDefaultNavigationTimeout(this.config.timeouts.navigation);
    await page.setDefaultTimeout(this.config.timeouts.default);
    await page.setJavaScriptEnabled(true);
    await page.setUserAgent(formattedUserAgent());
    this.pendingXHR = new PendingXHR(page);
  }

  async setupPageRequests(page) {
    page.on("request", (request) => {
      const resourceType = request.resourceType();

      if (["image", "stylesheet", "font", "media"].includes(resourceType)) {
        request.abort();
      }
    });

    page.on("requestfinished", (request) => {
      if (request.url().includes(".asmx") || request.url().includes(".aspx")) {
        const pageId = page.target()?._targetId || "unknown";
        console.log(`AJAX request completed in tab ${pageId}: ${request.url()}`);
      }
    });
  }

  async clickWithRetry(selector, retries = this.config.retries) {
    for (let i = 0; i < retries; i++) {
      try {
        await this.page.waitForSelector(selector, this.config.waitOptions);
        await this.page.click(selector);
        console.log(`Clicked ${selector} successfully on attempt ${i + 1}`);
        return;
      } catch (error) {
        if (i === retries - 1) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  async clickWithWaitForNavigation(selector, retries = this.config.retries) {
    for (let i = 0; i < retries; i++) {
      try {
        await this.page.waitForSelector(selector, this.config.waitOptions);
        await Promise.all([this.page.click(selector), this.page.waitForNavigation({ waitUntil: "networkidle0" })]);
        console.log(`Clicked ${selector} and waited for navigation successfully on attempt ${i + 1}`);
        return;
      } catch (error) {
        if (i === retries - 1) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  async clickCheckboxes(selector, count = 1) {
    try {
      await this.page.waitForSelector(selector);
      const checkboxes = await this.page.$$(selector);

      for (let index = 0; index < count; index++) {
        await checkboxes[index].click();
        console.log(`Clicked checkbox ${index + 1} of ${count}`);
        await this.pendingXHR.waitForAllXhrFinished();
      }
    } catch (error) {
      console.error(`Error checking boxes with selector ${selector}: ${error.message}`);
      throw error;
    }
  }

  async fillAspNetForm(formData) {
    try {
      console.log("📝 Starting form filling process...");
      
      for (const field of formData) {
        console.log(`🔧 Filling field: ${field.selector} (${field.type})`);
        
        await this.page.waitForSelector(field.selector, { timeout: 10000 });
        
        if (field.type === "label") {
          await this.clickWithRetry(field.selector);
          console.log(`✅ Clicked label: ${field.selector}`);
        } else if (field.type === "select") {
          await this.page.select(field.selector, field.value);
          console.log(`✅ Selected value '${field.value}' for: ${field.selector}`);
        } else if (field.type === "date") {
          const formattedDate = formatDate(new Date(), field.value || 0);
          console.log(`📅 Setting date: ${formattedDate} for: ${field.selector}`);
          
          // Clear the field first
          await this.page.click(field.selector);
          await this.page.keyboard.down('Control');
          await this.page.keyboard.press('KeyA');
          await this.page.keyboard.up('Control');
          await this.page.keyboard.press('Backspace');
          
          // Type the new date
          await this.page.type(field.selector, formattedDate);
          await this.page.click("body"); // click outside the date picker
          await sleep(1000); // Wait for date validation
          
          // Verify the date was set correctly
          const actualValue = await this.page.$eval(field.selector, el => el.value);
          console.log(`📅 Date field value: ${actualValue}`);
        }
        
        // Wait for any AJAX requests to complete
        await this.pendingXHR.waitForAllXhrFinished();
        await sleep(200); // Small delay between fields
      }
      
      console.log("✅ Form filling completed successfully");
      
      // Wait a bit more before proceeding
      await sleep(1000);
      
    } catch (error) {
      console.error(`❌ Error filling ASP.NET form: ${error.message}`);
      throw error;
    } finally {
      await this.pendingXHR.waitForAllXhrFinished();
    }
  }

  async cleanup() {
    try {
      console.log("Starting cleanup...");

      if (this.downloader) {
        await this.downloader.destroy();
        console.log("Downloader cleaned up");
      }

      if (this.pendingXHR) {
        this.pendingXHR = null;
      }

      if (this.page) {
        await this.page.close();
        console.log("Page closed");
      }

      if (this.browser) {
        await this.browser.close();
        console.log("Browser closed");
      }
    } catch (error) {
      console.error("Error during cleanup:", error.message);
    }
  }
}
