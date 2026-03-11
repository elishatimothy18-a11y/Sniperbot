import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';
import { Keypair, Connection, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import bs58 from 'bs58';

// Derive encryption key from bot token (unique per bot instance)
function getDerivedKey() {
  const secret = process.env.TELEGRAM_BOT_TOKEN || 'fallback-secret-key';
  return createHash('sha256').update(secret).digest();
}

export function encryptPrivateKey(privateKeyBase58) {
  const key = getDerivedKey();
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(privateKeyBase58, 'utf8'),
    cipher.final()
  ]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
}

export function decryptPrivateKey(encryptedStr) {
  const [ivHex, encryptedHex] = encryptedStr.split(':');
  const key = getDerivedKey();
  const iv = Buffer.from(ivHex, 'hex');
  const encrypted = Buffer.from(encryptedHex, 'hex');
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function generateNewWallet() {
  const keypair = Keypair.generate();
  const privateKeyBase58 = bs58.encode(keypair.secretKey);
  return {
    publicKey: keypair.publicKey.toBase58(),
    privateKeyBase58,
    keypair,
  };
}

export function loadWalletFromEncrypted(encryptedKey) {
  const privateKeyBase58 = decryptPrivateKey(encryptedKey);
  const keypair = Keypair.fromSecretKey(bs58.decode(privateKeyBase58));
  return keypair;
}

export function loadWalletFromPrivateKey(privateKeyBase58) {
  try {
    const keypair = Keypair.fromSecretKey(bs58.decode(privateKeyBase58));
    return keypair;
  } catch {
    return null;
  }
}

export async function getSOLBalance(walletAddress, connection) {
  try {
    const pubkey = new PublicKey(walletAddress);
    const balance = await connection.getBalance(pubkey);
    return balance / LAMPORTS_PER_SOL;
  } catch {
    return 0;
  }
}

export async function getTokenBalance(walletAddress, mintAddress, connection) {
  try {
    const wallet = new PublicKey(walletAddress);
    const mint = new PublicKey(mintAddress);
    const accounts = await connection.getParsedTokenAccountsByOwner(wallet, { mint });
    if (!accounts.value.length) return { amount: 0, decimals: 6 };
    const info = accounts.value[0].account.data.parsed.info;
    return {
      amount: parseFloat(info.tokenAmount.uiAmount),
      decimals: info.tokenAmount.decimals,
    };
  } catch {
    return { amount: 0, decimals: 6 };
  }
}
