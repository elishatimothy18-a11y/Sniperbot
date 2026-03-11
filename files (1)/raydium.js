import { Connection, PublicKey } from '@solana/web3.js';
import { EventEmitter } from 'events';
import { logger } from './logger.js';

const RAYDIUM_AMM = new PublicKey('675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8');
const SOL_MINT = 'So11111111111111111111111111111111111111112';

export class RaydiumListener extends EventEmitter {
  constructor(wsEndpoint) {
    super();
    this.wsEndpoint = wsEndpoint;
    this.connection = new Connection(wsEndpoint, { commitment: 'confirmed', wsEndpoint });
    this.subId = null;
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._subscribe();
    logger.info('[Raydium] Pool listener started');
  }

  stop() {
    this.running = false;
    if (this.subId !== null) {
      this.connection.removeAccountChangeListener(this.subId).catch(() => {});
      this.subId = null;
    }
  }

  _subscribe() {
    this.subId = this.connection.onLogs(RAYDIUM_AMM, async (logs) => {
      if (!this.running || logs.err) return;
      const isNew = logs.logs?.some(l =>
        l.includes('initialize2') || l.includes('InitializeInstruction2')
      );
      if (!isNew) return;

      try {
        const tx = await this.connection.getParsedTransaction(logs.signature, {
          maxSupportedTransactionVersion: 0,
          commitment: 'confirmed',
        });
        if (!tx?.transaction?.message?.accountKeys) return;

        const keys = tx.transaction.message.accountKeys.map(k =>
          typeof k === 'string' ? k : k.pubkey?.toBase58?.() || k.toString()
        );

        const baseMint = keys[8] || keys[5];
        const quoteMint = keys[9] || keys[6];
        if (!baseMint || !quoteMint) return;

        const isSOLPair = baseMint === SOL_MINT || quoteMint === SOL_MINT;
        if (!isSOLPair) return;

        const tokenMint = baseMint === SOL_MINT ? quoteMint : baseMint;

        this.emit('newPool', {
          dex: 'Raydium',
          tokenMint,
          signature: logs.signature,
          timestamp: Date.now(),
        });
      } catch (err) {
        logger.error(`[Raydium] Parse error: ${err.message}`);
      }
    }, 'confirmed');

    // Auto-reconnect
    this.connection._rpcWebSocket?.on('close', () => {
      if (this.running) {
        logger.warn('[Raydium] WS disconnected, reconnecting in 5s...');
        setTimeout(() => this._subscribe(), 5000);
      }
    });
  }
}
