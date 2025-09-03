import fs from "fs";
import path from "path";

export default class Downloader {
  constructor(downloadPath = "./downloads") {
    this.downloadPath = path.resolve(downloadPath);
    this.client = null;

    if (!fs.existsSync(this.downloadPath)) {
      fs.mkdirSync(this.downloadPath, { recursive: true });
    }
  }

  async initialize(page) {
    if (!page) {
      throw new Error("Page is not set. Please provide a valid Puppeteer page instance.");
    }

    this.client = await page.target().createCDPSession();
    await this.client.send("Page.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: this.downloadPath
    });
  }

  generateFilename(number) {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");
    const baseFilename = `download_${year}_${month}_${day}_${number}.zip`;

    // Check for existing files and increment if needed
    let counter = 1;
    let filename = baseFilename;

    while (fs.existsSync(path.join(this.downloadPath, filename))) {
      filename = `download_${year}_${month}_${day}_${number}_${counter}.zip`;
      counter++;
    }

    return filename;
  }

  downloadWillBeginHandler(downloadStarted, event) {
    downloadStarted.value = true;
    console.log("Download started:", event.suggestedFilename);
  }

  downloadProgressHandler(timeout, cleanup, resolve, reject, expectedFilename, event) {
    if (event.state === "completed") {
      clearTimeout(timeout);
      cleanup();

      const originalPath = path.join(this.downloadPath, event.suggestedFilename || "download.zip");
      const newPath = path.join(this.downloadPath, expectedFilename);

      try {
        if (fs.existsSync(originalPath)) {
          fs.renameSync(originalPath, newPath);
          resolve({
            success: true,
            filePath: newPath,
            filename: expectedFilename
          });
        } else {
          reject(new Error("Downloaded file not found"));
        }
      } catch (error) {
        reject(new Error(`Failed to rename file: ${error.message}`));
      }
    } else if (event.state === "canceled" || event.state === "interrupted") {
      clearTimeout(timeout);
      cleanup();
      reject(new Error(`Download failed: ${event.state}`));
    }
  }

  cleanupDownloadListeners(downloadWillBeginHandler, downloadProgressHandler) {
    this.client.off("Page.downloadWillBegin", downloadWillBeginHandler);
    this.client.off("Page.downloadProgress", downloadProgressHandler);
  }

  async waitForDownload(expectedFilename, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const downloadStarted = { value: false };
      let timeout;

      const downloadWillBeginHandler = (event) => {
        this.downloadWillBeginHandler(downloadStarted, event);
      };

      const downloadProgressHandler = (event) => {
        this.downloadProgressHandler(timeout, cleanup, resolve, reject, expectedFilename, event);
      };

      const cleanup = () => {
        if (timeout) {
          clearTimeout(timeout);
        }
        this.cleanupDownloadListeners(downloadWillBeginHandler, downloadProgressHandler);
      };

      this.client.on("Page.downloadWillBegin", downloadWillBeginHandler);
      this.client.on("Page.downloadProgress", downloadProgressHandler);

      // Configurable timeout
      timeout = setTimeout(() => {
        cleanup();
        if (!downloadStarted.value) {
          reject(new Error("No download was initiated"));
        } else {
          reject(new Error(`Download timeout after ${timeoutMs / 1000} seconds`));
        }
      }, timeoutMs);
    });
  }

  async download(number, timeoutMs = 5000) {
    if (!this.client) {
      throw new Error("Downloader not initialized properly. CDP client is null.");
    }

    const expectedFilename = this.generateFilename(number);

    try {
      const result = await this.waitForDownload(expectedFilename, timeoutMs);
      return result;
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  async destroy() {
    if (this.client) {
      try {
        // Remove any remaining event listeners
        this.client.removeAllListeners("Page.downloadWillBegin");
        this.client.removeAllListeners("Page.downloadProgress");

        // Detach from the CDP session
        await this.client.detach();
        this.client = null;
        console.log("Downloader destroyed successfully");
      } catch (error) {
        console.warn("Error during downloader destruction:", error.message);
      }
    }
  }
}
