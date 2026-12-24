# SatoCryp — Cloudflare Workers + D1 Deployment Guide

Firebase ভার্সনটি **একদম অক্ষত** আছে। নিচের ধাপগুলো শেষ করলে Main Web App এবং Admin Panel (`?admin`) দুটোই **Cloudflare Workers + D1** ফ্রি টিয়ারে চলবে। সমস্যা হলে ১টি env variable বদলে সাথে সাথে Firebase-এ ব্যাক করতে পারবেন।

---

## ১. Cloudflare Worker ও D1 Database সেটআপ

টার্মিনালে `cloudflare/` ফোল্ডারে যান:

```bash
cd cloudflare
npm install
npx wrangler login
```

D1 database তৈরি করুন:

```bash
npx wrangler d1 create satocryp-db
```

আউটপুটে যে `database_id` পাবেন সেটি `cloudflare/wrangler.toml` ফাইলের `database_id` ফিল্ডে বসান। তারপর স্কিমা রান করুন:

```bash
npm run db:init:remote
```

---

## ২. সিক্রেটগুলো Cloudflare-এ সেট করুন (কোড বা চ্যাটে কখনো নয়)

নিজের টার্মিনালে নিচের ৪টি কমান্ড চালিয়ে মান বসান:

```bash
npx wrangler secret put TG_BOT_TOKEN
npx wrangler secret put JWT_SECRET
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
```

- `TG_BOT_TOKEN`: `@BotFather` থেকে পাওয়া বট টোকেন (বটকে চ্যানেলে Admin করে রাখবেন)।
- `JWT_SECRET`: লম্বা র‍্যান্ডম স্ট্রিং (কমপক্ষে ৩২ অক্ষর)।
- `ADMIN_EMAIL`: Admin Panel লগইন ইমেইল।
- `ADMIN_PASSWORD`: শক্তিশালী Admin Panel পাসওয়ার্ড।

তারপর Worker ডিপ্লয় করুন:

```bash
npm run deploy
```

ডিপ্লয় শেষে যে URL পাবেন (যেমন `https://satocryp-api.<your-subdomain>.workers.dev`) সেটি কপি করুন।

---

## ৩. Main Web App ও Admin Panel (Cloudflare Pages)

Cloudflare Dashboard → **Workers & Pages → Create → Pages** (GitHub বা `dist` আপলোড):

- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Environment Variables**:
  - `VITE_BACKEND_MODE` = `cloudflare`
  - `VITE_CF_API_URL` = `https://satocryp-api.<your-subdomain>.workers.dev`

ডিপ্লয় হলে:
- Main Mini App: `https://<your-site>.pages.dev`
- Admin Panel: `https://<your-site>.pages.dev/?admin`

---

## ৪. ডিপ্লয়ের পর ছোট চেকলিস্ট

1. `cloudflare/wrangler.toml`-এ `ALLOWED_ORIGINS`-এ আপনার Cloudflare Pages ডোমেইন বসিয়ে আবার `npm run deploy` করুন।
2. `public/tonconnect-manifest.json`-এর URL আপনার নতুন ডোমেইনে আপডেট করুন।
3. `src/lib/constants.ts`-এ `BOT_USERNAME` (`SatoCryp_bot`) এবং `src/main.tsx`-এ `twaReturnUrl` (`https://t.me/SatoCrypBot`) এক আছে কিনা মিলিয়ে নিন।
4. `@BotFather` → `/myapps` → Mini App URL আপডেট করে `https://<your-site>.pages.dev` দিন।
5. `src/lib/constants.ts`-এর `ADMIN_TON_ADDRESS` যাচাই করুন।

---

## ৫. Firebase থেকে পুরোনো ইউজার মাইগ্রেশন (ঐচ্ছিক)

পুরোনো Firebase ইউজারদের JSON এক্সপোর্ট থাকলে Admin JWT দিয়ে `POST /api/admin/import-users` কল করুন। এটি একই `telegramId`-এর ডুপ্লিকেট অ্যাকাউন্টগুলো থেকে সর্বোচ্চ কয়েনওয়ালা অ্যাকাউন্ট রেখে অটো-মার্জ করে D1-এ ইমপোর্ট করবে।

---

## ৬. সাথে সাথে Firebase-এ Rollback

কোনো সমস্যা হলে Cloudflare Pages Environment Variables থেকে:
- `VITE_BACKEND_MODE=firebase` সেট করুন (অথবা `VITE_CF_API_URL` মুছে দিন)
- তারপর **Retry deployment / Rebuild** করুন।

পুরোনো Firebase কনফিগ, Firestore rules এবং Auth কোড পুরোপুরি আগের মতোই সংরক্ষিত আছে।
