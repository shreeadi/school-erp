import { randomBytes } from 'node:crypto';

/**
 * Typed, validated environment configuration. The process refuses to start
 * when a required value is missing, so misconfiguration fails fast.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) throw new Error(`Environment variable ${name} must be an integer`);
  return n;
}

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  corsOrigins: string[];
  sessionTtlHours: number;
  platformSessionTtlHours: number;
  cookieSecure: boolean;
  maxFailedLogins: number;
  lockoutMinutes: number;
  enableJobs: boolean;
  loginRateLimitPerMinute: number;
  /** Public forms with no session (admission enquiries), per IP and minute. */
  publicFormRateLimitPerMinute: number;
  aiServiceUrl: string;
  aiServiceToken: string;
  storage: StorageConfig;
  razorpay: RazorpayConfig;
  notifications: NotificationsConfig;
}

export type ChannelDriver = 'none' | 'log' | 'smtp' | 'twilio' | 'meta';

export interface NotificationsConfig {
  /** Public address of the web app, for links in emails and messages. */
  appUrl: string;
  email: { driver: 'none' | 'log' | 'smtp'; from: string; smtp: { host: string; port: number; secure: boolean; user?: string; password?: string } };
  sms: { driver: 'none' | 'log' | 'twilio' };
  whatsapp: { driver: 'none' | 'log' | 'twilio' | 'meta'; phoneNumberId: string; accessToken: string; template: string; templateLanguage: string; apiUrl: string };
  twilio: { accountSid: string; authToken: string; smsFrom: string; whatsappFrom: string; apiUrl: string };
}

export interface RazorpayConfig {
  /** Online payments are offered only when both keys are set. Test keys start with rzp_test_. */
  keyId: string;
  keySecret: string;
  /** Secret set on the Razorpay webhook; webhooks are refused while it is empty. */
  webhookSecret: string;
  apiUrl: string;
}

export interface StorageConfig {
  driver: 'local' | 's3';
  /** local driver: directory for uploaded files (mount a volume here). */
  localDir: string;
  /** HMAC key for local download links. */
  signingSecret: string;
  maxFileBytes: number;
  /** Lifetime of a download link. */
  urlTtlSeconds: number;
  s3: { bucket: string; region: string; endpoint?: string; forcePathStyle: boolean; accessKeyId?: string; secretAccessKey?: string };
}

let cached: AppConfig | undefined;

function driver<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const raw = (process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  if (!(allowed as readonly string[]).includes(raw)) throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  return raw as T;
}

/**
 * Outbound channels. Outside production a missing driver means "log" (messages
 * are written to the API log and marked sent), so the whole flow can be tried
 * without accounts. In production a missing driver means "none" (not sent).
 */
function notificationsConfig(isProduction: boolean): NotificationsConfig {
  const fallback = isProduction ? 'none' : 'log';
  const cfg: NotificationsConfig = {
    appUrl: (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, ''),
    email: {
      driver: driver('EMAIL_DRIVER', ['none', 'log', 'smtp'] as const, fallback),
      from: process.env.EMAIL_FROM || 'School ERP <no-reply@school-erp.local>',
      smtp: {
        host: process.env.SMTP_HOST ?? '',
        port: int('SMTP_PORT', 587),
        secure: process.env.SMTP_SECURE === 'true',
        user: process.env.SMTP_USER || undefined,
        password: process.env.SMTP_PASSWORD || undefined,
      },
    },
    sms: { driver: driver('SMS_DRIVER', ['none', 'log', 'twilio'] as const, fallback) },
    whatsapp: {
      driver: driver('WHATSAPP_DRIVER', ['none', 'log', 'twilio', 'meta'] as const, fallback),
      phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
      accessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
      template: process.env.WHATSAPP_TEMPLATE ?? '',
      templateLanguage: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en',
      apiUrl: (process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v21.0').replace(/\/$/, ''),
    },
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
      authToken: process.env.TWILIO_AUTH_TOKEN ?? '',
      smsFrom: process.env.TWILIO_SMS_FROM ?? '',
      whatsappFrom: process.env.TWILIO_WHATSAPP_FROM ?? '',
      apiUrl: (process.env.TWILIO_API_URL || 'https://api.twilio.com').replace(/\/$/, ''),
    },
  };
  if (cfg.email.driver === 'smtp' && !cfg.email.smtp.host) throw new Error('SMTP_HOST is required when EMAIL_DRIVER=smtp');
  const twilioUsed = cfg.sms.driver === 'twilio' || cfg.whatsapp.driver === 'twilio';
  if (twilioUsed && (!cfg.twilio.accountSid || !cfg.twilio.authToken)) throw new Error('TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN are required for the twilio driver');
  if (cfg.sms.driver === 'twilio' && !cfg.twilio.smsFrom) throw new Error('TWILIO_SMS_FROM is required when SMS_DRIVER=twilio');
  if (cfg.whatsapp.driver === 'twilio' && !cfg.twilio.whatsappFrom) throw new Error('TWILIO_WHATSAPP_FROM is required when WHATSAPP_DRIVER=twilio');
  if (cfg.whatsapp.driver === 'meta' && (!cfg.whatsapp.phoneNumberId || !cfg.whatsapp.accessToken)) throw new Error('WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN are required when WHATSAPP_DRIVER=meta');
  return cfg;
}

export function loadConfig(): AppConfig {
  if (cached) return cached;
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  cached = {
    nodeEnv,
    isProduction,
    port: int('API_PORT', 4000),
    databaseUrl: required('DATABASE_URL'),
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    sessionTtlHours: int('SESSION_TTL_HOURS', 12),
    platformSessionTtlHours: int('PLATFORM_SESSION_TTL_HOURS', 4),
    cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProduction,
    maxFailedLogins: int('AUTH_MAX_FAILED_LOGINS', 5),
    lockoutMinutes: int('AUTH_LOCKOUT_MINUTES', 15),
    enableJobs: (process.env.ENABLE_JOBS ?? 'true') === 'true',
    loginRateLimitPerMinute: int('AUTH_LOGIN_RATE_LIMIT', 10),
    publicFormRateLimitPerMinute: int('PUBLIC_FORM_RATE_LIMIT', 5),
    aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://localhost:8000',
    aiServiceToken: process.env.AI_SERVICE_TOKEN ?? '',
    storage: {
      driver: process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local',
      localDir: process.env.STORAGE_DIR ?? './storage',
      // Outside production a missing secret gets a per-process random one: links then expire on restart.
      signingSecret: process.env.STORAGE_SIGNING_SECRET || (isProduction ? '' : randomBytes(32).toString('hex')),
      maxFileBytes: int('FILE_MAX_MB', 10) * 1024 * 1024,
      urlTtlSeconds: int('FILE_URL_TTL_SECONDS', 300),
      s3: {
        bucket: process.env.S3_BUCKET ?? '',
        region: process.env.S3_REGION ?? 'ap-south-1',
        endpoint: process.env.S3_ENDPOINT || undefined,
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
        accessKeyId: process.env.S3_ACCESS_KEY_ID || undefined,
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || undefined,
      },
    },
    razorpay: {
      keyId: process.env.RAZORPAY_KEY_ID ?? '',
      keySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
      apiUrl: (process.env.RAZORPAY_API_URL || 'https://api.razorpay.com').replace(/\/$/, ''),
    },
    notifications: notificationsConfig(isProduction),
  };
  if (Boolean(cached.razorpay.keyId) !== Boolean(cached.razorpay.keySecret)) {
    throw new Error('Set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither');
  }
  if (cached.storage.driver === 'local' && cached.storage.signingSecret.length < 32) {
    throw new Error('STORAGE_SIGNING_SECRET must be at least 32 characters in production');
  }
  if (cached.storage.driver === 's3' && !cached.storage.s3.bucket) {
    throw new Error('S3_BUCKET is required when STORAGE_DRIVER=s3');
  }
  if (isProduction && cached.aiServiceToken.length < 32) {
    throw new Error('AI_SERVICE_TOKEN must be at least 32 characters in production');
  }
  return cached;
}

export const SESSION_COOKIE = 'erp_session';
export const PLATFORM_SESSION_COOKIE = 'erp_platform_session';
