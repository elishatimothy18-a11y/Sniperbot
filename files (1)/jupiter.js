import axios from 'axios';
import {
  VersionedTransaction,
  LAMPORTS_PER_SOL,
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
} from '@solana/web3.js';
import { logger } from './logger.js';

const JUPITER_API = 'https://quote-api.jup.ag/v6';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const FEE_PERCENT = parseFloat(process.env.PROFIT_FEE_PERCENT || '1') / 100;

export class JupiterSwapper {
  constructor(connection) {
    this.connection = connection;
  }

  async getQuote(inputMint, outputMint, amountLamports, slippageBps) {
    const params = new URLSearchParams({
      inputMint, outputMint,
      amount: amountLamports.toString(),
      slippageBps: slippageBps.toString(),
      onlyDirectRoutes: 'false',
    });
    const res = await axios.get(`${JUPITER_API}/quote?${params}`, { timeout: 10000 });
    return res.data;
  }

  async buy(keypair, tokenMint, solAmount, slippageBps = 1000, priorityFee = 100000) {
    const amountLamports = Math.floor(solAmount * LAMPORTS_PER_SOL);
    const quote = await this.getQuote(SOL_MINT, tokenMint, amountLamports, slippageBps);

    const swapRes = await axios.post(`${JUPITER_API}/swap`, {
      quoteResponse: quote,
      userPublicKey: keypair.publicKey.toBase58(),
      wrapAndUnwrapSol: true,
      prioritizationFeeLamports: priorityFee,
      dynamicComputeUnitLimit: true,
    }, { timeout: 15000 });

    const tx = VersionedTransaction.deserialize(Buffer.from(swapRes.data.swapTransaction, 'base64'));
    tx.sign([keypair]);
    const txid = await this._sendAndConfirm(tx);

    return {
      txid,
      outputAmount: parseInt(quote.outAmount),
      inputSol: solAmount,
      dex: 'Jupiter',
    };
  }

  async sell(keypair, tokenMint, tokenAmount, decimals, slippageBps = 1000, priorityFee = 100000) {
    const amountRaw = Math.floor(tokenAmount * Math.pow(10, decimals));
    const quote = await this.getQuote(tokenMint, SOL_MINT, amountRaw, slippageBps);

    const swapRes = await axios.post(`${JUPITER_API}/swap`, {
      quoteResponse: quote,
      userPublicKey: keypair.publicKey.toBase58(),
      wrapAndUnwrapSol: true,
      prioritizationFeeLamports: priorityFee,
      dynamicComputeUnitLimit: true,
    }, { timeout: 15000 });

    const tx = VersionedTransaction.deserialize(Buffer.from(swapRes.data.swapTransaction, 'base64'));
    tx.sign([keypair]);
    const txid = await this._sendAndConfirm(tx);

    const solReceived = parseInt(quote.outAmount) / LAMPORTS_PER_SOL;
    return { txid, solReceived, dex: 'Jupiter' };
  }

  // Collect 1% fee on profit and send to owner's fee wallet
  async collectFee(keypair, profitSol) {
    const feeWallet = process.env.FEE_WALLET_ADDRESS;
    if (!feeWallet || profitSol <= 0) return null;

    const feeSol = profitSol * FEE_PERCENT;
    const feeLamports = Math.floor(feeSol * LAMPORTS_PER_SOL);
    if (feeLamports < 5000) return null; // Skip dust fees

    try {
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: keypair.publicKey,
          toPubkey: new PublicKey(feeWallet),
          lamports: feeLamports,
        })
      );
      const { blockhash } = await this.connection.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = keypair.publicKey;
      tx.sign(keypair);

      const txid = await this.connection.sendRawTransaction(tx.serialize(), {
        skipPreflight: true,
      });
      logger.info(`[Fee] Collected ${feeSol.toFixed(6)} SOL fee → ${feeWallet} | TX: ${txid}`);
      return { txid, feeSol };
    } catch (err) {
      logger.error(`[Fee] Collection failed: ${err.message}`);
      return null;
    }
  }

  async getTokenPrice(tokenMint) {
    try {
      const res = await axios.get(`https://price.jup.ag/v6/price?ids=${tokenMint}`, { timeout: 5000 });
      return res.data?.data?.[tokenMint]?.price || null;
    } catch { return null; }
  }

  async _sendAndConfirm(tx, retries = 3) {
    let lastErr;
    for (let i = 0; i < retries; i++) {
      try {
        const raw = tx.serialize();
        const txid = await this.connection.sendRawTransaction(raw, {
          skipPreflight: false,
          maxRetries: 2,
        });
        const bh = await this.connection.getLatestBlockhash();
        await this.connection.confirmTransaction({ signature: txid, ...bh }, 'confirmed');
        return txid;
      } catch (e) {
        lastErr = e;
        if (i < retries - 1) await new Promise(r => setTimeout(r, 1200));
      }
    }
    throw lastErr;
  }
}
