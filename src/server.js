/**
 * Entry point: load config, open the database, add demo data if it's empty,
 * and start the HTTP server. Also the last line of defence for errors that
 * escape a request (MFEN-13): they are logged before the process exits, and
 * Render restarts it.
 */
const http = require('node:http');
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { openDatabase } = require('./db/database');
const { seedDemoMusicians } = require('./db/seed');
const { createLogger } = require('./lib/logger');

// JSON lines in production (searchable in Render's log viewer), readable text locally.
const logger = createLogger({
  format: process.env.LOG_FORMAT || (process.env.NODE_ENV === 'production' ? 'json' : 'text'),
  level: process.env.LOG_LEVEL || 'info',
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { stack: reason && reason.stack ? reason.stack : String(reason) });
});
process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception — shutting down', { stack: err.stack });
  process.exit(1);
});

async function main() {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  const app = createApp({ config, db, logger });

  const profileCount = db.prepare('SELECT COUNT(*) AS n FROM profiles').get().n;
  if (config.seedCount > 0 && profileCount === 0) {
    const created = await seedDemoMusicians(db, { count: config.seedCount });
    logger.info(`Database was empty: added ${created} demo musicians.`);
  }

  // Clear out expired sessions once an hour.
  setInterval(() => app.services.authService.purgeExpiredSessions(), 60 * 60 * 1000).unref();

  const server = http.createServer(app.handler);
  server.listen(config.port, () => {
    logger.info(`Musician Finder listening on http://localhost:${config.port} (${config.nodeEnv})`, {
      version: config.version,
      commit: config.commit,
    });
  });

  const shutdown = () => {
    logger.info('Shutting down...');
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  logger.error('Server failed to start', { stack: err.stack || String(err) });
  process.exit(1);
});
