/** Health check and the lookup lists the forms need. */
const { SKILL_LEVELS, AVAILABILITY_OPTIONS, DISTANCE_OPTIONS, REPORT_REASONS } = require('../lib/validation');

const AVAILABILITY_LABELS = {
  'weekday-daytime': 'Weekday daytime',
  'weekday-evenings': 'Weekday evenings',
  weekends: 'Weekends',
  flexible: 'Flexible',
};

function registerMetaRoutes(router, { db, lookups, startedAt, config, metrics }) {
  // NFR5: checked by the uptime workflow and by the CD job after each deploy.
  router.get('/health', (req, res) => {
    let database = 'ok';
    try {
      db.prepare('SELECT 1').get();
    } catch {
      database = 'error';
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(database === 'ok' ? 200 : 503).json({
      status: database === 'ok' ? 'ok' : 'degraded',
      database,
      version: config.version,
      commit: config.commit,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      // MFEN-13: traffic, error rate, latency and the last server error since this process started.
      metrics: metrics ? metrics.snapshot() : undefined,
    });
  });

  router.get('/api/options', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      instruments: lookups.listInstruments(),
      genres: lookups.listGenres(),
      skillLevels: SKILL_LEVELS,
      availability: AVAILABILITY_OPTIONS.map((key) => ({ key, label: AVAILABILITY_LABELS[key] })),
      distances: DISTANCE_OPTIONS,
      reportReasons: REPORT_REASONS,
    });
  });
}

module.exports = { registerMetaRoutes };
