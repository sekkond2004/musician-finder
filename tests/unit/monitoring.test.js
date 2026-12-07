const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createLogger, silentLogger } = require('../../src/lib/logger');
const { Metrics } = require('../../src/lib/metrics');
const { FakeClock } = require('../helpers/fakes');

function sink() {
  const lines = [];
  return { lines, write: (line) => lines.push(line) };
}

describe('logger (MFEN-13)', () => {
  it('writes JSON lines with level, time, message and fields', () => {
    const out = sink();
    const err = sink();
    const log = createLogger({ format: 'json', out, err });
    log.info('GET / 200', { requestId: 'abc', status: 200 });
    const entry = JSON.parse(out.lines[0]);
    assert.equal(entry.level, 'info');
    assert.equal(entry.msg, 'GET / 200');
    assert.equal(entry.requestId, 'abc');
    assert.equal(entry.status, 200);
    assert.ok(!Number.isNaN(Date.parse(entry.time)));
    assert.equal(err.lines.length, 0);
  });

  it('sends warnings and errors to stderr', () => {
    const out = sink();
    const err = sink();
    const log = createLogger({ format: 'json', out, err });
    log.warn('slow');
    log.error('boom', { stack: 'Error: boom' });
    assert.equal(out.lines.length, 0);
    assert.deepEqual(err.lines.map((l) => JSON.parse(l).level), ['warn', 'error']);
  });

  it('writes readable text lines and skips empty fields', () => {
    const out = sink();
    createLogger({ format: 'text', out }).info('started', { port: 3000, commit: null, note: 'two words' });
    assert.match(out.lines[0], /^\[info\] \S+ started port=3000 note="two words"\n$/);
  });

  it('drops lines below the configured level', () => {
    const out = sink();
    const err = sink();
    const log = createLogger({ level: 'warn', out, err });
    log.debug('x');
    log.info('y');
    log.warn('z');
    assert.equal(out.lines.length + err.lines.length, 1);
  });

  it('the silent logger accepts every level', () => {
    ['debug', 'info', 'warn', 'error'].forEach((lvl) => assert.equal(silentLogger[lvl]('x'), undefined));
  });
});

describe('metrics (MFEN-13)', () => {
  it('counts requests by status class and computes the 5xx error rate', () => {
    const m = new Metrics();
    [200, 201, 302, 404, 500].forEach((status) => m.record({ status, durationMs: 5 }));
    const snap = m.snapshot();
    assert.equal(snap.requests, 5);
    assert.deepEqual(snap.byStatus, { '2xx': 2, '3xx': 1, '4xx': 1, '5xx': 1 });
    assert.equal(snap.errorRatePercent, 20);
    assert.ok(snap.memoryMb > 0);
  });

  it('reports latency percentiles with the nearest-rank method', () => {
    const m = new Metrics();
    assert.deepEqual(m.snapshot().latencyMs, { p50: null, p95: null, p99: null });
    for (let ms = 1; ms <= 100; ms += 1) m.record({ status: 200, durationMs: ms });
    assert.deepEqual(m.snapshot().latencyMs, { p50: 50, p95: 95, p99: 99 });
  });

  it('keeps only the most recent window of latencies', () => {
    const m = new Metrics({ windowSize: 3 });
    [1000, 1000, 1000, 1, 2, 3].forEach((ms) => m.record({ status: 200, durationMs: ms }));
    assert.equal(m.latencies.length, 3);
    assert.equal(m.percentile(100), 3);
    assert.equal(m.snapshot().requests, 6, 'the request count still includes everything');
  });

  it('remembers the last server error with a timestamp and request id', () => {
    const clock = new FakeClock();
    const m = new Metrics({ clock });
    m.recordError({ requestId: 'r1', method: 'GET', path: '/x', message: 'boom' });
    assert.deepEqual(m.snapshot().lastError, {
      at: new Date(clock.now()).toISOString(), requestId: 'r1', method: 'GET', path: '/x', message: 'boom',
    });
  });
});
