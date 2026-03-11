import winston from 'winston';
import { mkdirSync } from 'fs';

mkdirSync('./data/logs', { recursive: true });

const fmt = winston.format.printf(({ level, message, timestamp }) =>
  `[${timestamp}] ${level.toUpperCase()}: ${message}`
);

export const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp({ format: 'HH:mm:ss.SSS' }), fmt),
  transports: [
    new winston.transports.Console({ format: winston.format.combine(winston.format.colorize(), winston.format.timestamp({ format: 'HH:mm:ss.SSS' }), fmt) }),
    new winston.transports.File({ filename: './data/logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: './data/logs/bot.log' }),
  ],
});
