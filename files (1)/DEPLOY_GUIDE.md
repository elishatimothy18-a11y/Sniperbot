# 🚀 HOW TO DEPLOY YOUR SNIPER BOT
## (No coding skills needed — follow every step exactly)

---

## STEP 1 — Create a GitHub account (free)
1. Go to **https://github.com**
2. Click **Sign up** and create a free account
3. Verify your email

---

## STEP 2 — Upload the bot to GitHub
1. Go to **https://github.com/new**
2. Name the repository: `solana-sniper-pro`
3. Set it to **Private** (important!)
4. Click **Create repository**
5. Click **uploading an existing file**
6. Drag ALL the bot files into the upload area
7. Click **Commit changes**

---

## STEP 3 — Create Railway account (free hosting)
1. Go to **https://railway.app**
2. Click **Login with GitHub**
3. Authorize Railway

---

## STEP 4 — Deploy on Railway
1. Click **New Project**
2. Click **Deploy from GitHub repo**
3. Select your `solana-sniper-pro` repo
4. Railway will detect it automatically
5. Click **Deploy**

---

## STEP 5 — Set your environment variables (YOUR SECRETS)
In Railway, click your project → **Variables** tab, then add each one:

| Variable | What to put |
|----------|------------|
| `TELEGRAM_BOT_TOKEN` | Your token from @BotFather |
| `ADMIN_TELEGRAM_ID` | Your Telegram user ID (from @userinfobot) |
| `FEE_WALLET_ADDRESS` | Your Solana wallet address (public key only!) |
| `RPC_ENDPOINT` | `https://api.mainnet-beta.solana.com` (free) or Helius URL |
| `RPC_WS_ENDPOINT` | `wss://api.mainnet-beta.solana.com` |
| `PROFIT_FEE_PERCENT` | `1` |
| `ADMIN_TELEGRAM_ID` | Your numeric Telegram ID |

Click **Add** after each one.

---

## STEP 6 — Redeploy
After adding all variables:
1. Click **Deployments** tab
2. Click the 3 dots on your latest deploy
3. Click **Redeploy**

---

## STEP 7 — Test your bot!
1. Open Telegram
2. Search for your bot (the name you gave @BotFather)
3. Send `/start`
4. You should see the welcome message! 🎉

---

## HOW TO GET YOUR REQUIRED VALUES

### Telegram Bot Token
1. Open Telegram → search `@BotFather`
2. Send `/newbot`
3. Choose a name (e.g. "Solana Sniper Pro")
4. Choose a username ending in `bot` (e.g. `solanasniperxyz_bot`)
5. BotFather gives you a token — copy it

### Your Telegram User ID
1. Open Telegram → search `@userinfobot`
2. Send `/start`
3. It replies with your numeric ID (e.g. `123456789`)

### Your Solana Wallet Address (for fees)
- This is YOUR wallet where you receive 1% fees
- Open Phantom/Solflare → copy your public wallet address
- It looks like: `7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU`
- ⚠️ This is the PUBLIC address only — not your private key!

### Free RPC (Upgrade later for speed)
- Free: `https://api.mainnet-beta.solana.com`
- Better (sign up free): https://helius.xyz → copy your RPC URL

---

## MONETIZING YOUR BOT

### How the fee works:
- User buys a token for 0.1 SOL
- Token goes up, they sell for 0.3 SOL
- Profit = 0.2 SOL
- Your fee = 1% of 0.2 SOL = 0.002 SOL (~$0.30)
- If they lose money = you get NOTHING (fair!)

### How to promote your bot:
- Share your bot link: `https://t.me/YOUR_BOT_USERNAME`
- Post in Solana/crypto Telegram groups
- Post on Twitter/X with #Solana #Memecoin
- Create a simple YouTube tutorial showing how it works

### Admin commands (only you can use these):
- `/admin` — See total users, fees collected, volume
- `/broadcast <message>` — Message all users at once

---

## TROUBLESHOOTING

**Bot not responding?**
→ Check Railway logs (Deployments → click deploy → Logs)

**"Invalid token" error?**
→ Double-check your TELEGRAM_BOT_TOKEN in Railway Variables

**Transactions failing?**
→ Upgrade to a faster RPC (Helius free tier is much better)

**Users can't connect wallet?**
→ Make sure they're using a valid base58 Solana private key

---

## SUPPORT
If stuck, screenshot the Railway error logs and ask for help.
