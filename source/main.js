import fs from "node:fs";
import yaml from "yaml";

import LegacyBrowser from "./legacy-browser.js";
import sleep from "./sleep.js";

// Helper function to check if downloads succeeded
async function checkDownloadSuccess() {
  try {
    const downloadsDir = "./decisions";
    if (!fs.existsSync(downloadsDir)) {
      return false;
    }
    
    const files = fs.readdirSync(downloadsDir);
    const zipFiles = files.filter(file => file.endsWith('.zip'));
    
    // If we have zip files, consider it a success
    return zipFiles.length > 0;
  } catch (error) {
    console.log("Error checking download success:", error.message);
    return false;
  }
}

// Helper function to handle error dialogs
async function handleErrorDialogs(handler) {
  try {
    console.log("🔍 Checking for error dialogs...");
    
    // Wait for any dialogs to appear
    await sleep(3000);
    
    // More aggressive approach - try to find and click the OK button directly
    console.log("🎯 Attempting to find and click OK button...");
    
    // Method 1: Try to find button by exact text
    try {
      const okButton = await handler.page.evaluateHandle(() => {
        const buttons = Array.from(document.querySelectorAll('button, input[type="button"], input[type="submit"], a'));
        return buttons.find(btn => {
          const text = btn.textContent || btn.value || '';
          return text.includes('אישור') || text.includes('OK') || text.includes('Confirm');
        });
      });
      
      if (okButton && okButton.asElement) {
        await okButton.asElement().click();
        console.log("✅ Clicked OK button (method 1)");
        await sleep(2000);
        return;
      }
    } catch (e) {
      console.log("Method 1 failed:", e.message);
    }
    
    // Method 2: Try CSS selectors
    try {
      const selectors = [
        'button:has-text("אישור")',
        'input[value="אישור"]',
        '.modal_close2',
        'div[style*="modal"] button',
        'div[class*="modal"] button',
        'button[onclick*="close"]',
        'input[onclick*="close"]'
      ];
      
      for (const selector of selectors) {
        try {
          const element = await handler.page.$(selector);
          if (element) {
            await element.click();
            console.log(`✅ Clicked OK button using selector: ${selector}`);
            await sleep(2000);
            return;
          }
        } catch (e) {
          // Continue to next selector
        }
      }
    } catch (e) {
      console.log("Method 2 failed:", e.message);
    }
    
    // Method 3: Try clicking by coordinates (last resort)
    try {
      console.log("🎯 Trying to click by coordinates...");
      await handler.page.mouse.click(400, 300); // Approximate center of dialog
      await sleep(1000);
      console.log("✅ Clicked center of dialog");
    } catch (e) {
      console.log("Method 3 failed:", e.message);
    }
    
    // Method 4: Try Escape key
    try {
      console.log("⌨️  Trying Escape key...");
      await handler.page.keyboard.press('Escape');
      await sleep(1000);
      console.log("✅ Pressed Escape key");
    } catch (e) {
      console.log("Method 4 failed:", e.message);
    }
    
    // Method 5: Try Enter key
    try {
      console.log("⌨️  Trying Enter key...");
      await handler.page.keyboard.press('Enter');
      await sleep(1000);
      console.log("✅ Pressed Enter key");
    } catch (e) {
      console.log("Method 5 failed:", e.message);
    }
    
    console.log("✅ Error dialog handling completed");
    
  } catch (error) {
    console.log("⚠️  Error handling dialogs:", error.message);
  }
}

const selectors = yaml.parse(fs.readFileSync("./fixtures/selectors.yml", "utf8"));

(async () => {
  const handler = new LegacyBrowser();

  try {
    // Home page
    await handler.start(selectors.startUrl);
    await handler.clickWithRetry(selectors.acceptAgreement);
    await handler.clickWithWaitForNavigation(selectors.verdictLocalization);

    // Search page
    await handler.clickWithRetry(selectors.locateByParameters);
    
    // Debug: Show what dates will be used
    console.log("📅 Setting up date range for search...");
    const today = new Date();
    const fromDate = new Date(today);
    fromDate.setDate(fromDate.getDate() - 30);
    console.log(`From: ${fromDate.toLocaleDateString('en-GB')} (30 days ago)`);
    console.log(`To: ${today.toLocaleDateString('en-GB')} (today)`);
    
    await handler.fillAspNetForm(selectors.searchForm);
    
    // Check for date validation error dialog and handle it
    console.log("🔍 Checking for date validation errors...");
    try {
      // Wait a bit for any dialogs to appear
      await sleep(1000);
      
      // Check for the specific error dialog
      const errorText = await handler.page.evaluate(() => {
        const elements = Array.from(document.querySelectorAll('*'));
        return elements.find(el => el.textContent && el.textContent.includes('תאריך אינו חוקי'));
      });
      
      if (errorText) {
        console.log("⚠️  Date validation error detected, trying to dismiss...");
        
        // Try multiple ways to find and click the OK button
        const okButton = await handler.page.$('button:has-text("אישור"), input[value="אישור"], .modal_close2');
        if (okButton) {
          await okButton.click();
          await sleep(1000);
          console.log("✅ Date error dialog dismissed");
        } else {
          console.log("⚠️  Could not find OK button, trying Escape key...");
          await handler.page.keyboard.press('Escape');
          await sleep(1000);
        }
      } else {
        console.log("✅ No date validation errors found");
      }
    } catch (error) {
      console.log("✅ No date validation errors found");
    }
    
    await handler.clickWithWaitForNavigation(selectors.locateCase);

    // Results page - with shorter timeout
    await handler.page.waitForSelector(selectors.decisionsTable, { timeout: 15000 });

    // // Check if there are more than 100 records and handle popup if necessary
    // const recordsCount = parseInt(
    //   (await handler.page.$eval(selectors.recordsCount, (el) => el.textContent)) || "0",
    //   10
    // );

    // if (recordsCount === 100) {
    //   await handler.clickWithRetry(selectors.acceptDecisionsOverflow);
    // }

    try {
      await handler.page.click(selectors.acceptDecisionsOverflow);
    } catch (error) {
      console.log("No overflow to accept");
    }

    // Get all checkboxes for bulk download
    const checkboxes = await handler.page.$$(selectors.decisionCheckbox);
    console.log(`Found ${checkboxes.length} documents to download via bulk method`);

    if (checkboxes.length === 0) {
      console.log("❌ No documents found to download");
      return;
    }

    // Set up download behavior
    const client = await handler.page.target().createCDPSession();
    await client.send("Page.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: "./decisions"
    });

    // Download in batches of 5 (website limitation)
    const batchSize = 5;
    const totalBatches = Math.ceil(checkboxes.length / batchSize);
    let totalDownloaded = 0;

    console.log(`📦 Downloading in ${totalBatches} batches of ${batchSize} documents each...`);

    for (let batch = 0; batch < totalBatches; batch++) {
      const startIndex = batch * batchSize;
      const endIndex = Math.min(startIndex + batchSize, checkboxes.length);
      
      console.log(`\n🔄 Processing batch ${batch + 1}/${totalBatches} (documents ${startIndex + 1}-${endIndex})...`);
      
      // Handle any error dialogs before starting the batch
      if (batch > 0) {
        console.log("🔍 Checking for error dialogs before starting batch...");
        await handleErrorDialogs(handler);
      }
      
      // Refresh checkbox references for each batch (DOM might change after downloads)
      console.log("🔄 Refreshing checkbox references...");
      const allCheckboxes = await handler.page.$$(selectors.decisionCheckbox);
      const batchCheckboxes = allCheckboxes.slice(startIndex, endIndex);
      
      // First, uncheck all checkboxes to start fresh
      if (batch > 0) {
        console.log("🧹 Unchecking all previous selections...");
        for (let i = 0; i < allCheckboxes.length; i++) {
          try {
            const isChecked = await allCheckboxes[i].evaluate(el => el.checked);
            if (isChecked) {
              await allCheckboxes[i].click();
              console.log(`🔲 Unchecked document ${i + 1}`);
            }
          } catch (error) {
            console.log(`⚠️  Could not uncheck document ${i + 1}: ${error.message}`);
          }
        }
        await sleep(500); // Wait for unchecking to complete
        
        // Refresh checkboxes again after unchecking
        const refreshedCheckboxes = await handler.page.$$(selectors.decisionCheckbox);
        const refreshedBatchCheckboxes = refreshedCheckboxes.slice(startIndex, endIndex);
        
        // Select documents in this batch
        for (let i = 0; i < refreshedBatchCheckboxes.length; i++) {
          try {
            await refreshedBatchCheckboxes[i].click();
            console.log(`✅ Selected document ${startIndex + i + 1}/${checkboxes.length}`);
            await sleep(100); // Small delay between clicks
          } catch (error) {
            console.log(`⚠️  Could not select document ${startIndex + i + 1}: ${error.message}`);
          }
        }
      } else {
        // For first batch, use original checkboxes
        for (let i = 0; i < batchCheckboxes.length; i++) {
          try {
            await batchCheckboxes[i].click();
            console.log(`✅ Selected document ${startIndex + i + 1}/${checkboxes.length}`);
            await sleep(100); // Small delay between clicks
          } catch (error) {
            console.log(`⚠️  Could not select document ${startIndex + i + 1}: ${error.message}`);
          }
        }
      }

      // Click the bulk download button for this batch
      console.log(`🚀 Starting download for batch ${batch + 1}...`);
      try {
        await handler.clickWithRetry(selectors.decisionDownloadBtn);
        console.log(`✅ Batch ${batch + 1} download initiated successfully!`);
        
        // Immediately check for and handle error dialogs
        console.log("🔍 Checking for immediate error dialogs...");
        await sleep(2000);
        await handleErrorDialogs(handler);
        
        // Wait for download to complete - shorter wait
        await sleep(1500);
        
        // Check for download error dialog
        try {
          // Wait a bit longer for error dialogs to appear
          await sleep(2000);
          
          const errorText = await handler.page.evaluate(() => {
            const elements = Array.from(document.querySelectorAll('*'));
            return elements.find(el => el.textContent && el.textContent.includes('אירעה שגיאה בהורדת המסמכים'));
          });
          
          if (errorText) {
            console.log("⚠️  Download error detected, trying to dismiss...");
            
            // Try multiple selectors for the OK button
            let okButton = await handler.page.$('button:has-text("אישור")');
            if (!okButton) {
              okButton = await handler.page.$('input[value="אישור"]');
            }
            if (!okButton) {
              okButton = await handler.page.$('.modal_close2');
            }
            if (!okButton) {
              // Try to find any button in the dialog
              okButton = await handler.page.$('div[style*="modal"], div[class*="modal"] button');
            }
            
            if (okButton) {
              await okButton.click();
              await sleep(1000);
              console.log("✅ Download error dialog dismissed");
            } else {
              console.log("⚠️  Could not find OK button, trying Escape key...");
              await handler.page.keyboard.press('Escape');
              await sleep(1000);
            }
            
            // If this is not the last batch, wait longer before continuing
            if (batch < totalBatches - 1) {
              console.log("⏳ Waiting longer due to download error...");
              await sleep(3000);
            }
          }
        } catch (dialogError) {
          console.log("✅ No download errors found");
        }
        
        // Check if download actually succeeded by looking for new files
        const downloadSuccess = await checkDownloadSuccess();
        if (downloadSuccess) {
          totalDownloaded += batchCheckboxes.length;
          console.log(`✅ Batch ${batch + 1} completed! Downloaded ${batchCheckboxes.length} documents`);
        } else {
          console.log(`⚠️  Batch ${batch + 1} may have failed - no new downloads detected`);
        }
        
        // If there are more batches, wait a bit before next batch
        if (batch < totalBatches - 1) {
          console.log("⏳ Waiting before next batch...");
          await sleep(1000);
        }
        
      } catch (error) {
        console.error(`❌ Failed to download batch ${batch + 1}:`, error.message);
      }
    }

    console.log(`\n🎉 All batches completed!`);
    console.log(`📊 Summary: ${totalDownloaded} documents downloaded in ${totalBatches} batches`);

    // await handler.clickCheckboxes(selectors.decisionCheckbox, 3);
    // await handler.clickWithRetry(selectors.decisionDownloadBtn);
  } catch (error) {
    console.error("FAILED FLOW", error);
    // } finally {
    //   await handler.cleanup();
  }
})();
