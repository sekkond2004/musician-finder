/**
 * In-memory request metrics for basic monitoring (MFEN-13).
 *
 * The request logger middleware calls record() when each response finishes.
 * /health returns snapshot(), so the uptime workflow, the CD job and a
 * developer with curl all see the same numbers: traffic, error rate, latency
 * percentiles and the last server error, without an external APM service.
 *
 * Numbers reset when the process restarts (which Render does on every
 * deploy). Latency percentiles use the most recent `windowSize` requests so
 * memory use stays constant.
 */
class Metrics {
  /**
   * @param {object} [options]
   * @param {{now:() => number}} [options.clock]
   * @param {number} [options.windowSize] how many recent latencies to keep
   */
  constructor({ clock = { now: () => Date.now() }, windowSize = 1000 } = {}) {
    this.clock = clock;
    this.windowSize = windowSize;
    this.startedAt = clock.now();
    this.total = 0;
    this.byClass = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
    this.latencies = [];
    this.next = 0; // ring-buffer write position
    this.lastError = null;
  }

  /** Record one finished request. */
  record({ status, durationMs }) {
    this.total += 1;
    const cls = `${Math.floor(status / 100)}xx`;
    if (cls in this.byClass) this.byClass[cls] += 1;
    if (this.latencies.length < this.windowSize) this.latencies.push(durationMs);
    else this.latencies[this.next] = durationMs;
    this.next = (this.next + 1) % this.windowSize;
  }

  /** Remember the most recent unexpected error (the error handler calls this). */
  recordError({ requestId, method, path, message }) {
    this.lastError = { at: new Date(this.clock.now()).toISOString(), requestId, method, path, message };
  }

  /** Value at percentile p (0–100) of the latency window, nearest-rank method. */
  percentile(p) {
    if (this.latencies.length === 0) return null;
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
    return Math.round(sorted[rank - 1] * 10) / 10;
  }

  snapshot() {
    const errorRate = this.total ? this.byClass['5xx'] / this.total : 0;
    return {
      requests: this.total,
      byStatus: { ...this.byClass },
      errorRatePercent: Math.round(errorRate * 10000) / 100,
      latencyMs: { p50: this.percentile(50), p95: this.percentile(95), p99: this.percentile(99) },
      lastError: this.lastError,
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    };
  }
}

module.exports = { Metrics };
