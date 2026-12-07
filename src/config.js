/**
 * Central configuration. Every setting comes from an environment variable with
 * a safe default, so the app runs locally with no setup and on Render with only
 * NODE_ENV=production set.
 */
const path = require('node:path');
const { version } = require('../package.json');

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  return {
    nodeEnv,
    version,
    // Render sets RENDER_GIT_COMMIT for every deploy. /health reports it so the
    // CD job can confirm the commit it just tested is the one that is live.
    commit: env.RENDER_GIT_COMMIT || env.GIT_COMMIT || null,
    isProduction: nodeEnv === 'production',
    port: Number(env.PORT) || 3000,
    databasePath:
      env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'musician-finder.db'),
    seedCount: env.SEED_COUNT === undefined ? 60 : Number(env.SEED_COUNT),
    zipLookupEnabled: env.ZIP_LOOKUP_ENABLED !== 'false',
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000, // FR2: a session lasts 7 days
    login: {
      maxFailures: 5, // US-2: 5 failed attempts...
      windowMs: 15 * 60 * 1000, // ...within 15 minutes...
      lockMs: 15 * 60 * 1000, // ...blocks login for 15 minutes
    },
    messaging: {
      maxLength: 2000, // US-8: a message is 1 to 2,000 characters
      maxPerWindow: 30, // US-8: at most 30 messages...
      windowMs: 60 * 60 * 1000, // ...per rolling hour
    },
    publicDir: path.join(__dirname, '..', 'public'),
  };
}

module.exports = { loadConfig };
