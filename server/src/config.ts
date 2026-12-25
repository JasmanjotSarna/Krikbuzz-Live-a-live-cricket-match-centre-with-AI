import dotenv from 'dotenv';

dotenv.config();

export interface AppConfig {
  port: number;
  nodeEnv: string;
  databaseUrl: string | undefined;
  redisUrl: string | undefined;
  jwtSecret: string;
  jwtExpiresIn: string;
  geminiApiKey: string | undefined;
  adminEmail: string;
  adminPassword: string;
  corsOrigin: string;
  runSimulator: boolean;
  instanceId: string;
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  vapidSubject: string;
  simulatorIntervalMs: number;
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const jwtSecret =
    process.env.JWT_SECRET ||
    (nodeEnv === 'production' ? '' : 'krikbuzz-dev-secret-change-in-production');

  if (!jwtSecret) {
    throw new Error('JWT_SECRET must be set in production');
  }

  return {
    port: Number(process.env.PORT || 3001),
    nodeEnv,
    databaseUrl: process.env.DATABASE_URL || undefined,
    redisUrl: process.env.REDIS_URL || undefined,
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
    geminiApiKey: process.env.GEMINI_API_KEY || undefined,
    adminEmail: process.env.ADMIN_EMAIL || 'admin@krikbuzz.live',
    adminPassword: process.env.ADMIN_PASSWORD || 'admin1234',
    corsOrigin: process.env.CORS_ORIGIN || '*',
    runSimulator: process.env.RUN_SIMULATOR !== 'false',
    instanceId: process.env.INSTANCE_ID || `instance-${process.pid}`,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || undefined,
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || undefined,
    vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live',
    simulatorIntervalMs: Number(process.env.SIMULATOR_INTERVAL_MS || 2500),
  };
}
