# Chrome Web Store Privacy Practices — FitLimit

## Single Purpose Statement
Compress user-selected images, animated GIFs, and videos locally in the browser to fit a target file size limit, with no external uploads.

## Permission Justifications
- **`sidePanel`**: Provides a persistent Chrome Side Panel workspace for batch compression, before/after comparison, and folder drag-and-drop alongside any browser tab.
- **`storage`**: Stores the user's preferred compression preset/recipe locally in `chrome.storage.local`.

## Remote Code
No. All compression logic and encoders are bundled locally in the submitted package.

## Data Usage Disclosures
- **User data collected by the developer**: None. The extension makes zero network requests and processes all media locally in memory.
- **Privacy Policy URL**: https://github.com/sumoward/fitlimit/blob/main/PRIVACY.md
