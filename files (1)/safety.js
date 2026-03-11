import axios from 'axios';
import { PublicKey } from '@solana/web3.js';
import { logger } from './logger.js';

export class SafetyChecker {
  constructor(connection) {
    this.connection = connection;
  }

  async check(mintAddress) {
    const result = { score: 100, warnings: [], safe: true };
    try {
      const info = await this.connection.getParsedAccountInfo(new PublicKey(mintAddress));
      const data = info?.value?.data?.parsed?.info;
      if (!data) { result.score -= 20; result.warnings.push('⚠️ Cannot parse token data'); return result; }

      if (data.mintAuthority) { result.score -= 35; result.warnings.push('🔴 Mint authority NOT revoked (devs can print tokens)'); }
      else result.warnings.push('✅ Mint authority revoked');

      if (data.freezeAuthority) { result.score -= 35; result.warnings.push('🔴 Freeze authority NOT revoked (devs can freeze wallets)'); }
      else result.warnings.push('✅ Freeze authority revoked');

      if (data.decimals === 0) { result.score -= 10; result.warnings.push('⚠️ Zero decimals (unusual)'); }
    } catch (e) {
      result.score -= 15;
      result.warnings.push(`⚠️ Check failed: ${e.message}`);
    }
    if (result.score < 0) result.score = 0;
    if (result.score < 40) result.safe = false;
    return result;
  }

  async getCoinGeckoData(mintAddress) {
    try {
      const headers = process.env.COINGECKO_API_KEY
        ? { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } : {};
      const res = await axios.get(
        `https://api.coingecko.com/api/v3/coins/solana/contract/${mintAddress}`,
        { headers, timeout: 5000 }
      );
      const d = res.data;
      return {
        found: true,
        name: d.name, symbol: d.symbol?.toUpperCase(),
        price: d.market_data?.current_price?.usd || 0,
        marketCap: d.market_data?.market_cap?.usd || 0,
        volume24h: d.market_data?.total_volume?.usd || 0,
        change24h: d.market_data?.price_change_percentage_24h || 0,
        twitter: d.links?.twitter_screen_name ? `https://twitter.com/${d.links.twitter_screen_name}` : null,
        telegram: d.links?.telegram_channel_identifier ? `https://t.me/${d.links.telegram_channel_identifier}` : null,
      };
    } catch { return { found: false }; }
  }

  emoji(score) {
    if (score >= 80) return '🟢';
    if (score >= 55) return '🟡';
    if (score >= 35) return '🟠';
    return '🔴';
  }
}
