export interface Config {
  databaseUrl: string;
  port: number;
  /** The address employees open. The printed QR code contains it. */
  publicUrl: string;
  /** How many reverse proxies stand in front of the app. */
  trustProxy: number;
  /** For example smtp://user:password@mail.example:587. Empty means emails are recorded but not sent. */
  smtpUrl: string;
  mailFrom: string;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const port = Number(env.PORT ?? 4000);
  const trustProxy = Number(env.TRUST_PROXY ?? 0);
  if (!Number.isInteger(port) || !Number.isInteger(trustProxy)) throw new Error('PORT and TRUST_PROXY must be whole numbers');
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://mmrc:mmrc_dev_only@127.0.0.1:5433/mmrc_cafe',
    port,
    publicUrl: new URL(env.PUBLIC_URL ?? 'http://localhost:5173').origin,
    trustProxy,
    smtpUrl: env.SMTP_URL ?? '',
    mailFrom: env.MAIL_FROM ?? 'MMRC Café <no-reply@localhost>',
  };
}
