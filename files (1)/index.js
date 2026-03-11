import 'dotenv/config';
import { Connection } from '@solana/web3.js';
import { SniperBot } from './bot.js';
import { RaydiumListener } from './raydium.js';
import { JupiterSwapper } from './jupiter.js';
import { SafetyChecker } from './safety.js';
import { loadWalletFromEncrypted } from './crypto.js';
import { getAllActiveUsers, openPosition, closePosition, logTrade, getPosition } from './database.js';
import { logger } from './logger.js';

// ─── VALIDATE ENV ────────────────────────────────────────────────────────────
const required = ['TELEGRAM_BOT_TOKEN', 'RPC_ENDPOINT', 'FEE_WALLET_ADDRESS', 'ADMIN_TELEGRAM_ID'];
for (const v of required) {
  if (!process.env[v]) {
    console.error(`\n❌ Missing required config: ${v}`);
    console.error(`👉 Copy .env.example to .env and fill in all values\n`);
    process.exit(1);
  }
}

// ─── BOOT ─────────────────────────────────────────────────────────────────────
logger.info('🚀 Starting Solana Sniper Pro...');

const connection = new Connection(process.env.RPC_ENDPOINT, {
  commitment: 'confirmed',
  confirmTransactionInitialTimeout: 30000,
});

const jupiter = new JupiterSwapper(connection);
const safety = new SafetyChecker(connection);
const bot = new SniperBot(process.env.TELEGRAM_BOT_TOKEN, connection);

// ─── RAYDIUM LISTENER ────────────────────────────────────────────────────────
const wsEndpoint = process.env.RPC_WS_ENDPOINT ||
  process.env.RPC_ENDPOINT.replace('https://', 'wss://').replace('http://', 'ws://');

const listener = new RaydiumListener(wsEndpoint);

listener.on('newPool', async (poolEvent) => {
  logger.info(`[Sniper] New pool: ${poolEvent.tokenMint}`);

  // Notify all users (active or not)
  await bot.notifyNewPool(poolEvent);

  // Auto-snipe for users with sniper enabled
  const activeUsers = getAllActiveUsers();
  for (const user of activeUsers) {
    if (!user.encrypted_key) continue;

    try {
      // Safety check if enabled
      if (user.safety_check) {
        const check = await safety.check(poolEvent.tokenMint);
        if (!check.safe) {
          logger.info(`[Sniper] Skipped ${poolEvent.tokenMint} for user ${user.telegram_id} — safety score ${check.score}`);
          await bot.notifyAutoSnipeResult(user.telegram_id, {
            success: false, mint: poolEvent.tokenMint,
            error: `Safety score too low (${check.score}/100)`,
          });
          continue;
        }
      }

      const keypair = loadWalletFromEncrypted(user.encrypted_key);
      const result = await jupiter.buy(
        keypair, poolEvent.tokenMint,
        user.buy_amount_sol, user.slippage_bps, user.priority_fee
      );

      const price = await jupiter.getTokenPrice(poolEvent.tokenMint);
      openPosition(user.telegram_id, poolEvent.tokenMint, '???', user.buy_amount_sol, result.outputAmount, price);
      logTrade(user.telegram_id, poolEvent.tokenMint, '???', 'buy', user.buy_amount_sol, result.outputAmount, price, 0, 0, result.txid, result.dex);

      await bot.notifyAutoSnipeResult(user.telegram_id, {
        success: true, mint: poolEvent.tokenMint,
        sol: user.buy_amount_sol, txid: result.txid,
      });

      // Set up auto-sell monitor
      if (user.auto_sell_x > 0 || user.stop_loss_pct > 0) {
        monitorPosition(user, poolEvent.tokenMint, price, keypair);
      }

    } catch (err) {
      logger.error(`[Sniper] Auto-buy failed for user ${user.telegram_id}: ${err.message}`);
      await bot.notifyAutoSnipeResult(user.telegram_id, {
        success: false, mint: poolEvent.tokenMint, error: err.message,
      });
    }

    await new Promise(r => setTimeout(r, 200)); // Stagger requests
  }
});

// ─── POSITION MONITOR (auto-sell / stop-loss) ────────────────────────────────
function monitorPosition(user, tokenMint, entryPrice, keypair) {
  if (!entryPrice) return;

  const interval = setInterval(async () => {
    const pos = getPosition(user.telegram_id, tokenMint);
    if (!pos) { clearInterval(interval); return; }

    try {
      const currentPrice = await jupiter.getTokenPrice(tokenMint);
      if (!currentPrice) return;

      const pnlPct = ((currentPrice - entryPrice) / entryPrice) * 100;

      const shouldSell =
        (user.auto_sell_x > 0 && currentPrice >= entryPrice * user.auto_sell_x) ||
        (user.stop_loss_pct > 0 && pnlPct <= -user.stop_loss_pct);

      if (!shouldSell) return;
      clearInterval(interval);

      const reason = pnlPct > 0 ? `Auto-sell at +${pnlPct.toFixed(1)}%` : `Stop-loss at ${pnlPct.toFixed(1)}%`;
      logger.info(`[Monitor] ${reason} for ${tokenMint}`);

      const { amount, decimals } = await import('./crypto.js').then(m =>
        m.getTokenBalance(keypair.publicKey.toBase58(), tokenMint, connection)
      );
      if (amount <= 0) return;

      const result = await jupiter.sell(keypair, tokenMint, amount, decimals, user.slippage_bps, user.priority_fee);
      const profit = result.solReceived - pos.bought_sol;
      let feeSol = 0;
      if (profit > 0) {
        const fee = await jupiter.collectFee(keypair, profit);
        if (fee) feeSol = fee.feeSol;
      }

      closePosition(user.telegram_id, tokenMint);
      logTrade(user.telegram_id, tokenMint, '???', 'sell', result.solReceived, amount, currentPrice, profit, feeSol, result.txid, result.dex);

      await bot.notifyAutoSnipeResult(user.telegram_id, {
        success: true, mint: tokenMint,
        sol: result.solReceived, txid: result.txid,
        extra: reason,
      });
    } catch (err) {
      logger.error(`[Monitor] Error: ${err.message}`);
    }
  }, 10000);
}

// ─── START ───────────────────────────────────────────────────────────────────
listener.start();
logger.info('✅ Bot is LIVE! Send /start on Telegram to begin.');

process.on('SIGINT', () => { listener.stop(); process.exit(0); });
process.on('SIGTERM', () => { listener.stop(); process.exit(0); });
