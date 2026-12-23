# Nexora Credentials & API Setup Guide (বাংলা নির্দেশিকা)

এই গাইডে ধাপে ধাপে **Telegram Admin Bot (`@NexoraCentralBot`)**, **Firebase Service Account (`nexora-2023`)**, এবং **YouTube Data API v3 OAuth 2.0** কনফিগার করার সম্পূর্ণ নিয়ম দেওয়া হলো।

---

## ১. সতর্কতা (Security Rules)

- কোনো সিক্রেট কী, পাসওয়ার্ড, `FIREBASE_SERVICE_ACCOUNT_KEY`, `TELEGRAM_BOT_TOKEN`, `GOOGLE_CLIENT_SECRET`, বা `TOKEN_ENCRYPTION_SECRET` কখনোই GitHub-এ আপলোড করবেন না বা কোনো `VITE_` দিয়ে শুরু হওয়া ভ্যারিয়েবলে লিখবেন না।
- সব সার্ভার সিক্রেট শুধুমাত্র আপনার Termux-এর `~/My-Nexora/.env` ফাইলে বা সার্ভার এনভায়রনমেন্ট ভ্যারিয়েবলে থাকবে।

### অটোমেটেড সহজ সেটআপ (সুপারিশকৃত)
হাতে `nano .env` না করে সরাসরি নিচের স্ক্রিপ্টটি চালাতে পারেন — এটি প্রতিটি credential আলাদাভাবে নিরাপদ (হাইড করা) ইনপুট নেবে, Firebase JSON `project_id === "nexora-2023"` যাচাই করবে, এবং Node.js `crypto` দিয়ে `TOKEN_ENCRYPTION_SECRET`, `SERVER_WRITE_SECRET` ও `TELEGRAM_WEBHOOK_SECRET` স্বয়ংক্রিয়ভাবে তৈরি করবে:
```bash
chmod +x scripts/termux/*.sh
./scripts/termux/setup-credentials.sh
```

---

## ২. Telegram BotFather & Super Admin ID (`@NexoraCentralBot`)

1. **Bot Token সংগ্রহ**:
   - Telegram-এ `@BotFather` ওপেন করুন।
   - আপনার বর্তমান বট `@NexoraCentralBot`-এর টোকেন দেখার জন্য `/mybots` -> `@NexoraCentralBot` -> **API Token** ক্লিক করুন (অথবা প্রয়োজনে Revoke করে নতুন টোকেন নিন)।
   - `.env` ফাইলে বসান:
     ```env
     TELEGRAM_BOT_USERNAME="NexoraCentralBot"
     TELEGRAM_BOT_TOKEN="আপনার_বট_টোকেন"
     ```
2. **Super Admin Numeric Telegram ID**:
   - আপনার নিশ্চিতকৃত Super Admin Numeric ID হলো `8367461848` (অন্য কারো আইডি যাচাই করতে `@userinfobot` ব্যবহার করতে পারেন)।
   - শুধু ইউজারনেম নয়, **সঠিক সংখ্যাসূচক আইডি** বসাবেন:
     ```env
     TELEGRAM_SUPER_ADMIN_ID="8367461848"
     TELEGRAM_ADMIN_IDS=""
     ```
3. **Webhook Secret (যদি কখনো Webhook মোড ব্যবহার করেন)**:
   - Termux-এ একটি র‍্যান্ডম সিক্রেট তৈরি করুন:
     ```bash
     openssl rand -hex 32
     ```
   - `.env` ফাইলে বসান:
     ```env
     TELEGRAM_WEBHOOK_SECRET="উপরে_পাওয়া_র‍্যান্ডম_হেক্স"
     ```

---

## ৩. Firebase Service Account (`nexora-2023`)

1. [Firebase Console](https://console.firebase.google.com) -> প্রজেক্ট **`nexora-2023`** ওপেন করুন।
2. উপরের গিয়ার আইকন (**Project Settings**) -> **Service accounts** ট্যাবে যান।
3. **Firebase Admin SDK** সেকশনে **Node.js** সিলেক্ট করে **Generate new private key** বাটনে ক্লিক করে JSON ফাইলটি ডাউনলোড করুন।
4. নিশ্চিত হোন ফাইলের ভেতর `"project_id": "nexora-2023"` লেখা আছে।
5. Termux-এ এক লাইনের Base64 অথবা মিনিফায়েড JSON বানাতে পারেন:
   ```bash
   # Base64 হিসেবে (সবচেয়ে নিরাপদ — কোনো newline ভাঙে না)
   base64 -w 0 ~/storage/downloads/nexora-2023-firebase-adminsdk-*.json
   ```
6. `.env` ফাইলে বসান:
   ```env
   FIREBASE_SERVICE_ACCOUNT_KEY="এখানে_Base64_অথবা_এক_লাইনের_JSON_বসান"
   ```

---

## ৪. Google Cloud Console -> YouTube Data API v3 & OAuth 2.0

মোবাইল বা সার্ভার থেকে সরাসরি YouTube-এ Unlisted/Private/Public ভিডিও আপলোডের জন্য এই ধাপটি প্রয়োজন:

1. [Google Cloud Console](https://console.cloud.google.com)-এ আপনার **`nexora-2023`** প্রজেক্টটি সিলেক্ট করুন।
2. বাম পাশের মেনু থেকে **APIs & Services -> Library** তে যান।
   - সার্চ করুন: **`YouTube Data API v3`**
   - **Enable** বাটনে ক্লিক করুন।
3. এরপর **APIs & Services -> OAuth consent screen** কনফিগার করুন:
   - User Type: **External** (যদি Workspace না থাকে) সিলেক্ট করে **Create** দিন।
   - App name: `Nexora Admin Uploader`, User support email ও Developer email: `raufurrahimssc2027@gmail.com`।
   - **Scopes** ধাপে নিচের স্কোপ দুইটি যোগ করুন:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
   - **Test users** সেকশনে আপনার Google/YouTube চ্যানেলের Gmail অ্যাকাউন্টটি যোগ করুন (যতক্ষণ অ্যাপ Testing মোডে থাকবে)।
4. এরপর **APIs & Services -> Credentials -> + CREATE CREDENTIALS -> OAuth client ID** ক্লিক করুন:
   - Application type: **Web application**
   - Name: `Nexora Termux Upload Client`
   - **Authorized redirect URIs**-এ নিচের URI যোগ করুন:
     - আপনার ফোনের লোকাল Termux সার্ভারের জন্য:
       ```
       http://127.0.0.1:3000/api/youtube/oauth/callback
       ```
     - এবং যদি `APP_URL` / Cloudflare Tunnel বা পাবলিক HTTPS ডোমেইন ব্যবহার করেন:
       ```
       https://your-domain.example/api/youtube/oauth/callback
       ```
5. তৈরি হওয়া **Client ID** এবং **Client Secret** আপনার `.env` ফাইলে বসান:
   ```env
   GOOGLE_CLIENT_ID="আপনার_CLIENT_ID.apps.googleusercontent.com"
   GOOGLE_CLIENT_SECRET="আপনার_CLIENT_SECRET"
   YOUTUBE_REDIRECT_URI="http://127.0.0.1:3000/api/youtube/oauth/callback"
   ```

---

## ৫. Encryption Secret ও Upload Configuration

1. Termux-এ একটি ৩২+ অক্ষরের এনক্রিপশন সিক্রেট তৈরি করুন (এটি দিয়ে YouTube Refresh Token AES-256-GCM এনক্রিপ্ট করে Firestore-এ রাখা হয়):
   ```bash
   openssl rand -hex 32
   ```
2. আপনার `.env` ফাইলে চূড়ান্ত অংশটি যোগ করুন:
   ```env
   BOT_MODE="polling"
   APP_URL="http://127.0.0.1:3000"
   VITE_APP_URL="http://127.0.0.1:3000"
   TOKEN_ENCRYPTION_SECRET="আপনার_র‍্যান্ডম_সিক্রেট"
   UPLOAD_DIRECTORY="./tmp/nexora-uploads"
   SERVER_WRITE_SECRET="আরেকটি_র‍্যান্ডম_সিক্রেট"
   ```
3. এরপর Admin Panel -> **Telegram Bot** ট্যাব থেকে **Connect YouTube Account** বাটনে ক্লিক করে ব্রাউজারে Google OAuth অনুমোদন সম্পন্ন করুন।
