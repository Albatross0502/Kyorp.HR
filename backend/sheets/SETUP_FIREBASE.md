# KYORP — Firebase + Google Apps Script + Netlify Setup

No Supabase and no Render required. Your website runs end-to-end on:
1. **Netlify** — Static hosting (fast, always on, free tier).
2. **Firebase (Firestore + Google Auth)** — Permanent database & secure Admin login.
3. **Google Apps Script** — Google Sheets sync + optional WhatsApp alerts (zero secret keys in browser code).

## Connect Your Google Sheet in 5 Quick Steps
1. Open a Google Sheet → **Extensions → Apps Script**.
2. Paste `backend/sheets/apps-script/KyorpFirebaseSync.gs` into `Code.gs` and save.
3. Click **Project Settings (gear icon) → Script Properties** and add:
   - `ADMIN_EMAIL` = `hardikgautam.2002@gmail.com`
   - `FIREBASE_API_KEY` = `apiKey` value from `firebase-applet-config.json`
   - `SPREADSHEET_ID` = *(only needed if your script is standalone instead of inside a Sheet)*
4. Run **`initializeKyorpWorkbook`** once from the toolbar to create all 6 tabs.
5. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
   Copy the URL ending in `/exec`, open **`#admin` → Integrations** on your site, paste it, click **Save Settings**, then **Verify Sheet**!
