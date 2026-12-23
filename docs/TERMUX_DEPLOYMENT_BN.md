# Nexora Telegram Admin Bot — Android Termux Deployment Guide (বাংলা)

এই গাইড অনুসরণ করে আপনি আপনার Android ফোনের **Termux** থেকে **Express Backend (`:3000`)**, **Long Polling Telegram Bot (`@NexoraCentralBot`)**, এবং **Smart Streaming YouTube Upload System** চালাতে পারবেন।

---

## ১. কেন Long Polling ও গুরুত্বপূর্ণ সীমাবদ্ধতা

- আপনার বট Android Termux থেকে **Long Polling (`getUpdates`)** মোডে চলে, তাই Render বা অন্য কোনো পেইড ক্লাউড সার্ভার প্রয়োজন নেই।
- **গুরুত্বপূর্ণ নিয়ম (Mutual Exclusion)**: একই সময়ে কখনোই **Webhook** এবং **Long Polling** একসাথে চালাবেন না। `start.sh` ও `run-telegram-polling.ts` স্বয়ংক্রিয়ভাবে পুরোনো webhook পরিষ্কার করে নেয় এবং `.nexora-bot-polling.pid` লকফাইল দিয়ে ডুপ্লিকেট প্রসেস আটকায়।
- **ভিডিও আপলোডের স্থির কনফিগারেশন**:
  - একসাথে সর্বোচ্চ চলমান আপলোড: **STRICTLY 1**
  - স্ট্রিমিং চাংক সাইজ: **8 MB** (`8 * 1024 * 1024` bytes) — কখনো পুরো ভিডিও RAM-এ লোড হয় না।
  - সর্বোচ্চ কিউ ক্যাপাসিটি: **15 টি জব** (`queued` জবের শুধু মেটাডাটা Firestore-এ থাকে; একসাথে একাধিক ৩ জিবি ফাইল ফোনে জমা হয় না)।
  - সর্বোচ্চ ভিডিও সাইজ: **3 GB** (ফোনের ফ্রি স্টোরেজ সাপেক্ষে)।

---

## ২. Termux প্রাথমিক ইনস্টলেশন

Termux অ্যাপটি (F-Droid থেকে ইনস্টল করা হলে সবচেয়ে ভালো) ওপেন করে কমান্ডগুলো চালান:

```bash
pkg update && pkg upgrade -y
pkg install -y nodejs git openssl termux-api
termux-setup-storage
```

> **Android ব্যাটারি অপ্টিমাইজেশন বন্ধ করুন**:
> Phone Settings -> Apps -> **Termux** -> Battery -> **Unrestricted / Don't optimize** সিলেক্ট করুন, যাতে ব্যাকগ্রাউন্ডে আপলোড ও বট বন্ধ না হয়।

---

## ৩. প্রজেক্ট ক্লোন ও ডিপেন্ডেন্সি ইনস্টল

```bash
cd ~
git clone https://github.com/raufurrahimssc2027-blip/My-Nexora.git
cd ~/My-Nexora
chmod +x scripts/termux/*.sh
./scripts/termux/install.sh
```

`install.sh` যা করবে:
- Node.js ভার্সন (`>= 18`) যাচাই করবে।
- রুট এবং `nexora-admin-web`-এর ডিপেন্ডেন্সি ইনস্টল করবে।
- `tmp/nexora-uploads` ও `tmp/nexora-logs` ফোল্ডার তৈরি করবে।
- `.env` না থাকলে `.env.example` থেকে তৈরি করবে।

---

## ৪. `.env` কনফিগারেশন (অটোমেটেড স্ক্রিপ্ট)

Termux-এ হাতে এডিট না করে নিচের কমান্ডটি চালিয়ে প্রতিটি সিক্রেট নিরাপদে সেট করুন:

```bash
./scripts/termux/setup-credentials.sh
```

স্ক্রিপ্টটি যা যা সেট ও যাচাই করবে (বিস্তারিত দেখুন `docs/CREDENTIALS_SETUP_BN.md`):
- `BOT_MODE="polling"` ও `APP_URL`
- `TELEGRAM_BOT_TOKEN` (টার্মিনালে echo না করে) এবং `TELEGRAM_SUPER_ADMIN_ID="8367461848"`
- `FIREBASE_SERVICE_ACCOUNT_KEY` (JSON ফাইলের `project_id === "nexora-2023"` যাচাই করে)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `YOUTUBE_REDIRECT_URI`
- Node.js `crypto` দিয়ে `TOKEN_ENCRYPTION_SECRET`, `SERVER_WRITE_SECRET` এবং `TELEGRAM_WEBHOOK_SECRET`

---

## ৫. দৈনন্দিন ব্যবহারের Termux কমান্ডসমূহ

| কাজ | কমান্ড |
|---|---|
| সার্ভার + বট চালু করা | `./scripts/termux/start.sh` |
| অবস্থা ও স্টোরেজ দেখা | `./scripts/termux/status.sh` |
| লাইভ লগ দেখা | `./scripts/termux/logs.sh` |
| লাইভ ডায়াগনস্টিকস চালানো | `./scripts/termux/diagnostics.sh` |
| রিস্টার্ট করা | `./scripts/termux/restart.sh` |
| সম্পূর্ণ বন্ধ করা | `./scripts/termux/stop.sh` |
| প্রোডাকশন বিল্ড তৈরি | `./scripts/termux/build.sh` |

> `start.sh` স্বয়ংক্রিয়ভাবে `termux-wake-lock` চালু করে যাতে স্ক্রিন অফ হলেও বট ও ইউটিউব আপলোড চলতে থাকে।

---

## ৬. YouTube-এ ৩ জিবি পর্যন্ত ভিডিও আপলোডের ওয়ার্কফ্লো

যেহেতু Telegram Bot API সরাসরি ৫০ MB-র বড় ফাইল বটে নিতে পারে না, তাই Nexora-তে হাইব্রিড সিস্টেম ব্যবহার করা হয়েছে:

1. Telegram-এ `@NexoraCentralBot`-কে `/uploads` বা **📤 Upload Manager -> 🎬 Queue New Video Upload** দিন।
2. Course -> Subject -> Chapter -> Lecture Title -> Privacy (`unlisted`/`private`/`public`) সিলেক্ট করুন।
3. বট আপনাকে একটি নিরাপদ, মেয়াদোত্তীর্ণ-সুরক্ষিত (Signed Token) মোবাইল ব্রাউজার লিংক দেবে:
   `http://127.0.0.1:3000/upload?token=...` (অথবা আপনার `APP_URL`)।
4. ফোনের ব্রাউজারে লিংকটি খুলে **3 GB পর্যন্ত যেকোনো ভিডিও** সিলেক্ট করুন।
5. ব্রাউজার `file.slice()` ব্যবহার করে **8 MB করে চাংক** সরাসরি ফোনের `tmp/nexora-uploads/<jobId>.part` ডিস্কে স্ট্রিম করবে (RAM ক্র্যাশ হবে না)।
6. স্ট্রিমিং শেষ হলে ব্যাকগ্রাউন্ড কিউ ওয়ার্কার **8 MB Resumable Upload** দিয়ে YouTube-এ পাঠাবে।
7. YouTube থেকে `videoId` পাওয়া ও `videos` API দিয়ে যাচাই করার পর:
   - স্বয়ংক্রিয়ভাবে কোর্স -> সাবজেক্ট -> চ্যাপ্টার -> লেকচারে YouTube URL সংযুক্ত হবে।
   - সবশেষে ফোনের অস্থায়ী `.part` ফাইল নিরাপদে ডিলিট হয়ে যাবে।
   - Telegram ও Admin Panel উভয় জায়গায় রিয়েল-টাইম নোটিফিকেশন পাবেন।

> **পজ / রিজিউম / রিট্রাই**: ইন্টারনেট চলে গেলে বা ফোন রিস্টার্ট হলে `/uploads` বা Admin Panel -> **Telegram Bot -> Upload Manager** থেকে সর্বশেষ বাইট অফসেট থেকেই আবার Resume করতে পারবেন।

---

## ৭. Admin Panel ব্যবহার

- আপনার Nexora Admin Panel-এ লগইন করে বাম/উপরের নেভিগেশনে **Telegram Bot** ট্যাব ওপেন করুন।
- এখান থেকেই YouTube OAuth কানেক্ট/ডিসকানেক্ট, Bot Pause/Resume, Queue Control, Sub-Admin ব্যবস্থাপনা, Settings পরিবর্তন এবং লাইভ Diagnostics ও Audit Logs দেখতে পারবেন।
