/**
 * Logger (MFEN-13). One line per event with a level, timestamp, message and
 * optional fields such as the request id.
 *
 *   production  → JSON lines, so Render's log search (or any log tool) can
 *                 filter by level, requestId, status or path.
 *   development → readable text lines.
 *
 * Every component receives the logger through createApp() (dependency
 * injection), so tests pass a silent or capturing logger instead.
 *
 * pino was planned (Jira MFEN-13); this ~40-line logger gives the same
 * structured output without adding the project's first npm dependency.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * @param {object} [options]
 * @param {'json'|'text'} [options.format]
 * @param {'debug'|'info'|'warn'|'error'} [options.level] lowest level written
 * @param {{write:(line:string) => void}} [options.out] where lines go (stdout by default)
 * @param {{write:(line:string) => void}} [options.err] where warn/error lines go (stderr by default)
 */
function createLogger({ format = 'text', level = 'info', out = process.stdout, err = process.stderr } = {}) {
  const min = LEVELS[level] || LEVELS.info;

  function write(lvl, message, fields = {}) {
    if (LEVELS[lvl] < min) return;
    const time = new Date().toISOString();
    let line;
    if (format === 'json') {
      line = JSON.stringify({ time, level: lvl, msg: message, ...fields });
    } else {
      const extras = Object.entries(fields)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}=${typeof v === 'string' && !/\s/.test(v) ? v : JSON.stringify(v)}`)
        .join(' ');
      line = `[${lvl}] ${time} ${message}${extras ? ` ${extras}` : ''}`;
    }
    (LEVELS[lvl] >= LEVELS.warn ? err : out).write(`${line}\n`);
  }

  return {
    debug: (msg, fields) => write('debug', msg, fields),
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
  };
}

/** Swallows everything; the default inside tests. */
const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

module.exports = { createLogger, silentLogger, LEVELS };
