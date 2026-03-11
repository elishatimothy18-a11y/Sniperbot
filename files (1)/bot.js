import TelegramBot from 'node-telegram-bot-api';
import { PublicKey } from '@solana/web3.js';
import {
  getUser, createUser, updateUser, setWallet,
  getAllActiveUsers, getOpenPositions, getPosition,
  openPosition, closePosition, logTrade, getRecentTrades,
  getAdminStats, getTotalUsers,
} from './database.js';
import {
  encryptPrivateKey, loadWalletFromEncrypted,
  loadWalletFromPrivateKey, generateNewWallet,
  getSOLBalance, getTokenBalance,
} from './crypto.js';
import { JupiterSwapper } from './jupiter.js';
import { SafetyChecker } from './safety.js';
import { logger } from './logger.js';

const ADMIN_ID = parseInt(process.env.ADMIN_TELEGRAM_ID || '0');
const FEE_PCT = parseFloat(process.env.PROFIT_FEE_PERCENT || '1');

export class SniperBot {
  constructor(token, connection) {
    this.bot = new TelegramBot(token, { polling: true });
    this.connection = connection;
    this.jupiter = new JupiterSwapper(connection);
    this.safety = new SafetyChecker(connection);
    // Track users waiting to paste their private key
    this.awaitingKey = new Set();
    this._register();
    logger.info('[Bot] Telegram bot started ✅');
  }

  // ─── GUARD: auto-create user on every message ───────────────────────────────
  async _withUser(msg, fn) {
    const id = msg.from.id;
    const user = createUser(id, msg.from.username, msg.from.first_name);
    if (user.is_banned) return;
    try { await fn(msg.chat.id, user); }
    catch (e) {
      logger.error(`[Bot] Error for user ${id}: ${e.message}`);
      await this._send(msg.chat.id, `❌ Something went wrong: ${e.message}`);
    }
  }

  _send(chatId, text, opts = {}) {
    return this.bot.sendMessage(chatId, text, { parse_mode: 'Markdown', ...opts });
  }

  _edit(chatId, msgId, text, opts = {}) {
    return this.bot.editMessageText(text, { chat_id: chatId, message_id: msgId, parse_mode: 'Markdown', ...opts });
  }

  // ─── REGISTER ALL HANDLERS ─────────────────────────────────────────────────
  _register() {
    const b = this.bot;

    b.onText(/\/start/, msg => this._withUser(msg, (c, u) => this._start(c, u)));
    b.onText(/\/help/, msg => this._withUser(msg, (c, u) => this._help(c, u)));
    b.onText(/\/wallet/, msg => this._withUser(msg, (c, u) => this._walletMenu(c, u)));
    b.onText(/\/balance/, msg => this._withUser(msg, (c, u) => this._balance(c, u)));
    b.onText(/\/sniper/, msg => this._withUser(msg, (c, u) => this._sniperMenu(c, u)));
    b.onText(/\/settings/, msg => this._withUser(msg, (c, u) => this._settings(c, u)));
    b.onText(/\/buy (.+)/, (msg, m) => this._withUser(msg, (c, u) => this._buyCommand(c, u, m[1])));
    b.onText(/\/sell (.+)/, (msg, m) => this._withUser(msg, (c, u) => this._sellCommand(c, u, m[1])));
    b.onText(/\/check (.+)/, (msg, m) => this._withUser(msg, (c, u) => this._checkToken(c, u, m[1])));
    b.onText(/\/positions/, msg => this._withUser(msg, (c, u) => this._positions(c, u)));
    b.onText(/\/history/, msg => this._withUser(msg, (c, u) => this._history(c, u)));
    b.onText(/\/stats/, msg => this._withUser(msg, (c, u) => this._stats(c, u)));

    // Admin commands
    b.onText(/\/admin/, msg => { if (msg.from.id === ADMIN_ID) this._adminPanel(msg.chat.id); });
    b.onText(/\/broadcast (.+)/, (msg, m) => { if (msg.from.id === ADMIN_ID) this._broadcast(m[1]); });

    // Handle private key pastes
    b.on('message', msg => this._withUser(msg, (c, u) => this._handleFreeText(c, u, msg)));

    // Inline keyboard callbacks
    b.on('callback_query', async q => {
      const user = createUser(q.from.id, q.from.username, q.from.first_name);
      if (user.is_banned) return;
      await this.bot.answerCallbackQuery(q.id).catch(() => {});
      await this._handleCallback(q, user);
    });

    logger.info('[Bot] All handlers registered');
  }

  // ─── /start ─────────────────────────────────────────────────────────────────
  async _start(chatId, user) {
    const hasWallet = !!user.wallet_address;
    const name = user.first_name || 'trader';

    await this._send(chatId,
      `👋 *Welcome to Solana Sniper Pro, ${name}!*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `⚡ Snipe new token launches on *Raydium* instantly\n` +
      `🔄 Best execution via *Jupiter*\n` +
      `🛡️ Built-in safety checks\n` +
      `💰 *1% fee on profits only* — no profit, no fee!\n\n` +
      (hasWallet
        ? `✅ Wallet connected: \`${user.wallet_address.slice(0,8)}...${user.wallet_address.slice(-4)}\``
        : `⚠️ *No wallet connected yet!* Use the button below to get started.`),
      {
        reply_markup: {
          inline_keyboard: [
            hasWallet
              ? [{ text: '💰 Balance', callback_data: 'balance' }, { text: '🎯 Sniper', callback_data: 'sniper_menu' }]
              : [{ text: '🔑 Connect Wallet', callback_data: 'wallet_menu' }],
            [{ text: '⚙️ Settings', callback_data: 'settings' }, { text: '📊 Positions', callback_data: 'positions' }],
            [{ text: '📜 Trade History', callback_data: 'history' }, { text: '❓ Help', callback_data: 'help' }],
          ]
        }
      }
    );
  }

  // ─── /help ──────────────────────────────────────────────────────────────────
  async _help(chatId, user) {
    await this._send(chatId,
      `📖 *COMMANDS*\n━━━━━━━━━━━━━━━━\n\n` +
      `*🔑 WALLET*\n` +
      `/wallet — Connect or manage wallet\n` +
      `/balance — Check SOL & token balances\n\n` +
      `*🎯 SNIPER*\n` +
      `/sniper — Sniper control panel\n\n` +
      `*💸 TRADING*\n` +
      `/buy <mint> [sol] — Buy a token\n` +
      `/sell <mint> [%] — Sell a token\n` +
      `/check <mint> — Safety check token\n\n` +
      `*📊 PORTFOLIO*\n` +
      `/positions — Open positions\n` +
      `/history — Recent trades\n` +
      `/stats — Your trading stats\n\n` +
      `*💰 FEES*\n` +
      `Only 1% on profitable trades.\n` +
      `No profit = zero fee. Ever.`
    );
  }

  // ─── WALLET MENU ────────────────────────────────────────────────────────────
  async _walletMenu(chatId, user) {
    const hasWallet = !!user.wallet_address;
    await this._send(chatId,
      `🔑 *WALLET*\n━━━━━━━━━━━━━━\n` +
      (hasWallet
        ? `Connected: \`${user.wallet_address}\`\n\n[View on Solscan](https://solscan.io/account/${user.wallet_address})`
        : `No wallet connected yet.\n\nChoose an option:`),
      {
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: hasWallet ? [
            [{ text: '🔄 Change Wallet', callback_data: 'wallet_change' }],
            [{ text: '🆕 Generate New Wallet', callback_data: 'wallet_generate' }],
          ] : [
            [{ text: '📥 Import Existing Wallet', callback_data: 'wallet_import' }],
            [{ text: '🆕 Generate New Wallet', callback_data: 'wallet_generate' }],
          ]
        }
      }
    );
  }

  // ─── BALANCE ────────────────────────────────────────────────────────────────
  async _balance(chatId, user) {
    if (!user.wallet_address) return this._send(chatId, '⚠️ No wallet connected. Use /wallet first.');
    const loading = await this._send(chatId, '⏳ Fetching balances...');
    const sol = await getSOLBalance(user.wallet_address, this.connection);
    const positions = getOpenPositions(user.telegram_id);

    let text = `💰 *BALANCES*\n━━━━━━━━━━━━━━\n⚡ SOL: *${sol.toFixed(4)} SOL*\n`;
    if (positions.length > 0) {
      text += `\n*Open Positions:*\n`;
      for (const pos of positions.slice(0, 5)) {
        const bal = await getTokenBalance(user.wallet_address, pos.token_mint, this.connection);
        text += `• ${pos.token_symbol}: ${bal.amount.toFixed(2)} tokens (${pos.bought_sol} SOL in)\n`;
      }
    }
    await this.bot.editMessageText(text, { chat_id: chatId, message_id: loading.message_id, parse_mode: 'Markdown' });
  }

  // ─── SNIPER MENU ────────────────────────────────────────────────────────────
  async _sniperMenu(chatId, user) {
    if (!user.wallet_address) return this._send(chatId, '⚠️ Connect a wallet first with /wallet');
    const active = user.sniper_active === 1;
    await this._send(chatId,
      `🎯 *SNIPER CONTROL*\n━━━━━━━━━━━━━━\n` +
      `Status: ${active ? '🟢 *ACTIVE*' : '🔴 *INACTIVE*'}\n` +
      `Buy amount: *${user.buy_amount_sol} SOL*\n` +
      `Slippage: *${user.slippage_bps / 100}%*\n` +
      `Priority fee: *${user.priority_fee} lamports*\n` +
      `Auto-sell: *${user.auto_sell_x > 0 ? user.auto_sell_x + 'x' : 'OFF'}*\n` +
      `Stop-loss: *${user.stop_loss_pct > 0 ? user.stop_loss_pct + '%' : 'OFF'}*\n\n` +
      `_When active, new Raydium launches are automatically sniped with your settings._`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: active ? '🔴 Turn OFF' : '🟢 Turn ON', callback_data: active ? 'sniper_off' : 'sniper_on' },
            ],
            [
              { text: '💰 Set Buy Amount', callback_data: 'set_amount' },
              { text: '📉 Set Slippage', callback_data: 'set_slippage' },
            ],
            [
              { text: '📈 Auto-Sell', callback_data: 'set_autosell' },
              { text: '🛑 Stop-Loss', callback_data: 'set_stoploss' },
            ],
          ]
        }
      }
    );
  }

  // ─── SETTINGS ───────────────────────────────────────────────────────────────
  async _settings(chatId, user) {
    await this._send(chatId,
      `⚙️ *SETTINGS*\n━━━━━━━━━━━━━━\n` +
      `💰 Buy amount: *${user.buy_amount_sol} SOL*\n` +
      `📉 Slippage: *${user.slippage_bps / 100}%* (${user.slippage_bps} bps)\n` +
      `⚡ Priority fee: *${user.priority_fee} lamports*\n` +
      `🛡️ Safety check: *${user.safety_check ? 'ON ✅' : 'OFF ⚠️'}*\n` +
      `📈 Auto-sell: *${user.auto_sell_x > 0 ? user.auto_sell_x + 'x' : 'OFF'}*\n` +
      `🛑 Stop-loss: *${user.stop_loss_pct > 0 ? '-' + user.stop_loss_pct + '%' : 'OFF'}*`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '💰 Buy Amount', callback_data: 'set_amount' }, { text: '📉 Slippage', callback_data: 'set_slippage' }],
            [{ text: '⚡ Priority Fee', callback_data: 'set_priority' }, { text: '🛡️ Safety Check', callback_data: 'toggle_safety' }],
            [{ text: '📈 Auto-Sell', callback_data: 'set_autosell' }, { text: '🛑 Stop-Loss', callback_data: 'set_stoploss' }],
          ]
        }
      }
    );
  }

  // ─── BUY COMMAND ────────────────────────────────────────────────────────────
  async _buyCommand(chatId, user, args) {
    if (!user.wallet_address || !user.encrypted_key) return this._send(chatId, '⚠️ Connect a wallet first with /wallet');
    const parts = args.trim().split(/\s+/);
    const mint = parts[0].trim();
    const solAmount = parts[1] ? parseFloat(parts[1]) : user.buy_amount_sol;

    let valid = true;
    try { new PublicKey(mint); } catch { valid = false; }
    if (!valid) return this._send(chatId, '❌ Invalid token mint address');
    if (isNaN(solAmount) || solAmount <= 0) return this._send(chatId, '❌ Invalid SOL amount');

    const sol = await getSOLBalance(user.wallet_address, this.connection);
    if (sol < solAmount + 0.005) return this._send(chatId, `❌ Insufficient balance. You have *${sol.toFixed(4)} SOL*, need *${(solAmount + 0.005).toFixed(4)} SOL*`);

    // Safety check
    if (user.safety_check) {
      const check = await this.safety.check(mint);
      if (!check.safe) {
        return this._send(chatId,
          `${this.safety.emoji(check.score)} *Safety score: ${check.score}/100 — Too risky!*\n\n${check.warnings.join('\n')}\n\nUse /check ${mint} for full details.`,
          { reply_markup: { inline_keyboard: [[{ text: '⚠️ Buy Anyway (risky!)', callback_data: `force_buy_${mint}_${solAmount}` }]] } }
        );
      }
    }

    await this._executeBuy(chatId, user, mint, solAmount);
  }

  async _executeBuy(chatId, user, mint, solAmount) {
    const loading = await this._send(chatId, `⏳ *Sniping...*\n💰 Buying with *${solAmount} SOL*`);
    try {
      const keypair = loadWalletFromEncrypted(user.encrypted_key);
      const result = await this.jupiter.buy(keypair, mint, solAmount, user.slippage_bps, user.priority_fee);
      const price = await this.jupiter.getTokenPrice(mint);

      openPosition(user.telegram_id, mint, '???', solAmount, result.outputAmount, price);
      logTrade(user.telegram_id, mint, '???', 'buy', solAmount, result.outputAmount, price, 0, 0, result.txid, result.dex);

      await this._edit(chatId, loading.message_id,
        `✅ *BUY SUCCESSFUL!*\n━━━━━━━━━━━━━━\n💰 Spent: *${solAmount} SOL*\n🪙 Received: *${result.outputAmount.toLocaleString()} tokens*\n⛽ Via: *${result.dex}*\n\n[View TX ↗](https://solscan.io/tx/${result.txid})`,
        {
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [
            [{ text: '💸 Sell 50%', callback_data: `sell_${mint}_50` }, { text: '💸 Sell 100%', callback_data: `sell_${mint}_100` }]
          ]}
        }
      );
    } catch (e) {
      await this._edit(chatId, loading.message_id, `❌ *Buy failed*\n\`${e.message}\``);
    }
  }

  // ─── SELL COMMAND ────────────────────────────────────────────────────────────
  async _sellCommand(chatId, user, args) {
    if (!user.wallet_address || !user.encrypted_key) return this._send(chatId, '⚠️ Connect a wallet first with /wallet');
    const parts = args.trim().split(/\s+/);
    const mint = parts[0].trim();
    const percent = parts[1] ? parseFloat(parts[1]) : 100;

    const { amount, decimals } = await getTokenBalance(user.wallet_address, mint, this.connection);
    if (amount <= 0) return this._send(chatId, '❌ No token balance found for this mint');

    const sellAmount = (amount * percent) / 100;
    const loading = await this._send(chatId, `⏳ *Selling ${percent}%...*`);

    try {
      const keypair = loadWalletFromEncrypted(user.encrypted_key);
      const result = await this.jupiter.sell(keypair, mint, sellAmount, decimals, user.slippage_bps, user.priority_fee);

      // Calculate profit and collect fee
      const pos = getPosition(user.telegram_id, mint);
      const costBasis = pos ? (pos.bought_sol * percent / 100) : 0;
      const profit = result.solReceived - costBasis;
      let feeSol = 0;
      let feeTxid = null;

      if (profit > 0) {
        const feeResult = await this.jupiter.collectFee(keypair, profit);
        if (feeResult) { feeSol = feeResult.feeSol; feeTxid = feeResult.txid; }
      }

      if (percent >= 100) closePosition(user.telegram_id, mint);
      logTrade(user.telegram_id, mint, pos?.token_symbol || '???', 'sell', result.solReceived, sellAmount, null, profit, feeSol, result.txid, result.dex);

      let text = `✅ *SELL SUCCESSFUL!*\n━━━━━━━━━━━━━━\n` +
        `🪙 Sold: *${sellAmount.toFixed(4)} tokens* (${percent}%)\n` +
        `💰 Received: *${result.solReceived.toFixed(4)} SOL*\n`;
      if (profit > 0) text += `📈 Profit: *+${profit.toFixed(4)} SOL* 🎉\n💸 Fee (1%): *${feeSol.toFixed(5)} SOL*\n`;
      else if (profit < 0) text += `📉 Loss: *${profit.toFixed(4)} SOL* (no fee charged)\n`;
      text += `\n[View TX ↗](https://solscan.io/tx/${result.txid})`;

      await this._edit(chatId, loading.message_id, text, { disable_web_page_preview: true });
    } catch (e) {
      await this._edit(chatId, loading.message_id, `❌ *Sell failed*\n\`${e.message}\``);
    }
  }

  // ─── CHECK TOKEN ─────────────────────────────────────────────────────────────
  async _checkToken(chatId, user, mintRaw) {
    const mint = mintRaw.trim();
    let valid = true;
    try { new PublicKey(mint); } catch { valid = false; }
    if (!valid) return this._send(chatId, '❌ Invalid mint address');

    await this._send(chatId, `🔍 Checking \`${mint}\`...`);
    const [check, cg] = await Promise.all([this.safety.check(mint), this.safety.getCoinGeckoData(mint)]);
    const e = this.safety.emoji(check.score);

    let text = `${e} *SAFETY REPORT*\n\`${mint}\`\n━━━━━━━━━━━━━━\nScore: *${check.score}/100*\n\n${check.warnings.join('\n')}\n`;
    if (cg.found) {
      text += `\n📊 *${cg.name} (${cg.symbol})*\n` +
        `Price: *$${cg.price?.toFixed(8)}*\n` +
        `Market Cap: *$${cg.marketCap?.toLocaleString()}*\n` +
        `24h Volume: *$${cg.volume24h?.toLocaleString()}*\n` +
        `24h Change: *${cg.change24h?.toFixed(2)}%*\n`;
      if (cg.twitter) text += `[Twitter](${cg.twitter})  `;
      if (cg.telegram) text += `[Telegram](${cg.telegram})`;
    } else {
      text += `\n⚠️ Not listed on CoinGecko yet`;
    }
    text += `\n\n[Solscan](https://solscan.io/token/${mint}) | [Birdeye](https://birdeye.so/token/${mint})`;

    await this._send(chatId, text, {
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: '💸 Buy Now', callback_data: `buy_${mint}_${user.buy_amount_sol}` }]] }
    });
  }

  // ─── POSITIONS ───────────────────────────────────────────────────────────────
  async _positions(chatId, user) {
    const positions = getOpenPositions(user.telegram_id);
    if (!positions.length) return this._send(chatId, '📊 *No open positions*');
    let text = `📊 *OPEN POSITIONS (${positions.length})*\n━━━━━━━━━━━━━━\n`;
    for (const p of positions) {
      const age = Math.floor((Date.now() / 1000 - p.entry_time) / 60);
      text += `\n🪙 \`${p.token_mint.slice(0, 12)}...\`\n   ${p.bought_sol} SOL in | ${age}m ago\n`;
    }
    await this._send(chatId, text);
  }

  // ─── HISTORY ─────────────────────────────────────────────────────────────────
  async _history(chatId, user) {
    const trades = getRecentTrades(user.telegram_id, 10);
    if (!trades.length) return this._send(chatId, '📜 *No trade history yet*');
    let text = `📜 *RECENT TRADES*\n━━━━━━━━━━━━━━\n`;
    for (const t of trades) {
      const date = new Date(t.timestamp * 1000).toLocaleDateString();
      const icon = t.action === 'buy' ? '🟢' : '🔴';
      text += `${icon} ${t.action.toUpperCase()} ${t.token_symbol} — ${t.sol_amount?.toFixed(4)} SOL (${date})\n`;
    }
    await this._send(chatId, text);
  }

  // ─── STATS ───────────────────────────────────────────────────────────────────
  async _stats(chatId, user) {
    await this._send(chatId,
      `📊 *YOUR STATS*\n━━━━━━━━━━━━━━\n` +
      `Total trades: *${user.total_trades}*\n` +
      `Total profit: *${(user.total_profit_sol || 0).toFixed(4)} SOL*\n` +
      `Fees paid: *${(user.total_fees_paid || 0).toFixed(5)} SOL*\n\n` +
      `_Fees = 1% on profitable trades only_`
    );
  }

  // ─── ADMIN PANEL ─────────────────────────────────────────────────────────────
  async _adminPanel(chatId) {
    const s = getAdminStats();
    await this._send(chatId,
      `👑 *ADMIN PANEL*\n━━━━━━━━━━━━━━\n` +
      `👥 Total users: *${s.totalUsers}*\n` +
      `🟢 Active snipers: *${s.activeUsers}*\n` +
      `📊 Total trades: *${s.totalTrades}*\n` +
      `💰 Total fees collected: *${s.totalFees?.toFixed(4)} SOL*\n` +
      `📦 Total volume: *${s.totalVolume?.toFixed(2)} SOL*\n\n` +
      `To broadcast: /broadcast <message>`
    );
  }

  async _broadcast(message) {
    const users = getAllActiveUsers();
    let sent = 0;
    for (const u of users) {
      try {
        await this._send(u.telegram_id, `📢 *Announcement*\n\n${message}`);
        sent++;
        await new Promise(r => setTimeout(r, 50));
      } catch {}
    }
    await this._send(ADMIN_ID, `✅ Broadcast sent to ${sent} users`);
  }

  // ─── FREE TEXT (for private key import flow) ──────────────────────────────
  async _handleFreeText(chatId, user, msg) {
    if (!msg.text || msg.text.startsWith('/')) return;

    // Awaiting private key
    if (this.awaitingKey.has(user.telegram_id)) {
      this.awaitingKey.delete(user.telegram_id);
      const key = msg.text.trim();

      // Delete user's message for security
      this.bot.deleteMessage(chatId, msg.message_id).catch(() => {});

      const keypair = loadWalletFromPrivateKey(key);
      if (!keypair) return this._send(chatId, '❌ Invalid private key. Make sure it is base58 encoded.');

      const encrypted = encryptPrivateKey(key);
      setWallet(user.telegram_id, keypair.publicKey.toBase58(), encrypted);

      await this._send(chatId,
        `✅ *Wallet connected!*\n\n` +
        `Address: \`${keypair.publicKey.toBase58()}\`\n\n` +
        `Your private key is encrypted and stored securely.\n` +
        `Use /balance to check your SOL balance.`
      );
      return;
    }

    // Awaiting settings input
    if (this.awaitingInput?.has(user.telegram_id)) {
      const { field, chatId: cid } = this.awaitingInput.get(user.telegram_id);
      this.awaitingInput.delete(user.telegram_id);
      await this._processSettingInput(cid, user, field, msg.text.trim());
    }
  }

  // ─── CALLBACK HANDLER ────────────────────────────────────────────────────────
  async _handleCallback(q, user) {
    const chatId = q.message.chat.id;
    const data = q.data;

    if (data === 'balance') return this._balance(chatId, user);
    if (data === 'sniper_menu') return this._sniperMenu(chatId, user);
    if (data === 'settings') return this._settings(chatId, user);
    if (data === 'positions') return this._positions(chatId, user);
    if (data === 'history') return this._history(chatId, user);
    if (data === 'help') return this._help(chatId, user);
    if (data === 'wallet_menu') return this._walletMenu(chatId, user);
    if (data === 'wallet_change') return this._walletMenu(chatId, user);

    if (data === 'sniper_on') {
      updateUser(user.telegram_id, { sniper_active: 1 });
      return this._send(chatId, '🟢 *Auto-Sniper ACTIVATED!*\n\nYou will be notified and auto-bought on every new Raydium launch.');
    }
    if (data === 'sniper_off') {
      updateUser(user.telegram_id, { sniper_active: 0 });
      return this._send(chatId, '🔴 *Auto-Sniper DEACTIVATED*');
    }

    if (data === 'wallet_import') {
      this.awaitingKey.add(user.telegram_id);
      return this._send(chatId,
        `🔑 *Import Wallet*\n\n` +
        `Please paste your *base58 private key* now.\n\n` +
        `⚠️ Your message will be deleted immediately for security.\n` +
        `⚠️ Use a *dedicated trading wallet* with only funds you're willing to trade.`
      );
    }

    if (data === 'wallet_generate') {
      const { publicKey, privateKeyBase58, keypair } = generateNewWallet();
      const encrypted = encryptPrivateKey(privateKeyBase58);
      setWallet(user.telegram_id, publicKey, encrypted);
      return this._send(chatId,
        `🆕 *New Wallet Generated!*\n\n` +
        `Address: \`${publicKey}\`\n\n` +
        `🔐 *Private Key (SAVE THIS NOW — shown once only!):*\n` +
        `\`${privateKeyBase58}\`\n\n` +
        `⚠️ *Write this down somewhere safe. If you lose it, your funds are gone forever.*\n\n` +
        `Fund this wallet with SOL to start sniping.`
      );
    }

    if (data === 'toggle_safety') {
      const newVal = user.safety_check ? 0 : 1;
      updateUser(user.telegram_id, { safety_check: newVal });
      return this._send(chatId, `🛡️ Safety check is now *${newVal ? 'ON ✅' : 'OFF ⚠️'}*`);
    }

    // Settings inputs
    if (['set_amount', 'set_slippage', 'set_priority', 'set_autosell', 'set_stoploss'].includes(data)) {
      if (!this.awaitingInput) this.awaitingInput = new Map();
      this.awaitingInput.set(user.telegram_id, { field: data, chatId });
      const prompts = {
        set_amount: '💰 Enter buy amount in SOL (e.g. `0.1`):',
        set_slippage: '📉 Enter slippage in bps (e.g. `1000` = 10%):',
        set_priority: '⚡ Enter priority fee in lamports (e.g. `100000`):',
        set_autosell: '📈 Enter auto-sell multiplier (e.g. `2` = sell at 2x, `0` = off):',
        set_stoploss: '🛑 Enter stop-loss % (e.g. `50` = sell if -50%, `0` = off):',
      };
      return this._send(chatId, prompts[data]);
    }

    if (data.startsWith('buy_')) {
      const parts = data.slice(4).split('_');
      const mint = parts[0];
      const sol = parseFloat(parts[1]) || user.buy_amount_sol;
      return this._executeBuy(chatId, user, mint, sol);
    }

    if (data.startsWith('force_buy_')) {
      const parts = data.slice(10).split('_');
      const mint = parts[0];
      const sol = parseFloat(parts[1]) || user.buy_amount_sol;
      return this._executeBuy(chatId, user, mint, sol);
    }

    if (data.startsWith('sell_')) {
      const parts = data.slice(5).split('_');
      const mint = parts[0];
      const pct = parseFloat(parts[1]) || 100;
      return this._sellCommand(chatId, user, `${mint} ${pct}`);
    }
  }

  async _processSettingInput(chatId, user, field, value) {
    const updates = {};
    const num = parseFloat(value);
    if (isNaN(num) || num < 0) return this._send(chatId, '❌ Invalid value');

    if (field === 'set_amount') {
      if (num <= 0 || num > 10) return this._send(chatId, '❌ Must be between 0.001 and 10 SOL');
      updates.buy_amount_sol = num;
    } else if (field === 'set_slippage') {
      if (num < 50 || num > 5000) return this._send(chatId, '❌ Must be between 50 and 5000 bps');
      updates.slippage_bps = Math.round(num);
    } else if (field === 'set_priority') {
      updates.priority_fee = Math.round(num);
    } else if (field === 'set_autosell') {
      updates.auto_sell_x = num;
    } else if (field === 'set_stoploss') {
      if (num > 100) return this._send(chatId, '❌ Must be 0–100');
      updates.stop_loss_pct = num;
    }

    updateUser(user.telegram_id, updates);
    await this._send(chatId, `✅ Setting updated!`);
  }

  // ─── CALLED BY SNIPER ENGINE ─────────────────────────────────────────────────
  async notifyNewPool(poolEvent) {
    const users = getAllActiveUsers();
    for (const u of users) {
      try {
        const { tokenMint, dex, signature } = poolEvent;
        await this._send(u.telegram_id,
          `🚨 *NEW LAUNCH DETECTED!*\n━━━━━━━━━━━━━━\n` +
          `🔄 DEX: *${dex}*\n` +
          `🪙 Mint: \`${tokenMint}\`\n` +
          `[Solscan ↗](https://solscan.io/tx/${signature})`,
          {
            disable_web_page_preview: true,
            reply_markup: { inline_keyboard: [[
              { text: '🔍 Safety Check', callback_data: `check_${tokenMint}` },
              { text: `⚡ Snipe (${u.buy_amount_sol} SOL)`, callback_data: `buy_${tokenMint}_${u.buy_amount_sol}` },
            ]]}
          }
        );
      } catch {}
      await new Promise(r => setTimeout(r, 50));
    }
  }

  async notifyAutoSnipeResult(telegramId, event) {
    try {
      const msg = event.success
        ? `✅ *AUTO-SNIPE SUCCESS!*\n🪙 \`${event.mint}\`\n💰 ${event.sol} SOL\n[TX ↗](https://solscan.io/tx/${event.txid})`
        : `❌ *AUTO-SNIPE FAILED*\n🪙 \`${event.mint}\`\n⚠️ ${event.error}`;
      await this._send(telegramId, msg, { disable_web_page_preview: true });
    } catch {}
  }
}
