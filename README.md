# SpendLimit V5.1

V5.1 fixes Wallet/Shortcuts ingestion while preserving the V5 billing-cycle history.

## Fixes

- Adds a direct Shortcut-friendly cloud endpoint. A Wallet Shortcut can call `/api/spendlimit?sync=...&amount=...&merchant=...` with **Get Contents of URL** and save the transaction without opening Safari.
- Keeps the existing browser/PWA URL import path for backwards compatibility.
- If a valid `sync` parameter is included in a browser import URL, the app now honors that sync code even if Safari has stale local storage.
- Bumps the service-worker cache so iPhones receive the updated app files.

## Recommended Wallet Shortcut

Build a URL like:

`https://YOUR-SITE.netlify.app/api/spendlimit?sync=YOUR_SYNC_CODE&amount=[Amount]&merchant=[Merchant]`

Use the real **Amount** and **Merchant** Transaction variables in Shortcuts. Then add **Get Contents of URL** and remove **Open URLs**. The request can stay as GET.

Keep your sync code private. It is the key to your SpendLimit cloud profile.

## Deploy

```bash
git add .
git commit -m "SpendLimit V5.1 Wallet shortcut fix"
git push origin main
```
