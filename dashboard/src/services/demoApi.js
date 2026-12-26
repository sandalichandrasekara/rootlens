/**
 * In-browser stand-in for the RootLens API, used when the dashboard is
 * deployed without a backend (no REACT_APP_API_URL), e.g. a static Vercel
 * deployment.
 *
 * It mirrors the Go API's demo mode (pkg/api/handlers.go): a simulated queue
 * that workloads fill and purges empty, desired replicas = ceil(depth /
 * threshold) capped at 10, 400 NO_WORKLOAD when the queue is empty, and the
 * same three scale-up scenarios in rotation. The analyses in
 * demoScenarios.json were recorded from the real rule engine and ML
 * explainers; every result keeps data_source "simulated".
 *
 * Responses use axios' shape ({ data }), and errors use the shape of the
 * interceptor in api.js ({ status, message, data }).
 */
import scenarios from './demoScenarios.json';

const THRESHOLD = 50;
const MAX_REPLICAS = 10;
const HISTORY_LIMIT = 50;

// Kept in sessionStorage so a refresh or a deep link keeps the visitor's
// workload and history for the rest of the tab session.
const STORAGE_KEY = 'rootlens-browser-demo';
const initial = () => ({ queueDepth: 0, history: [], next: 0 });
const load = () => {
  try { return { ...initial(), ...JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '{}') }; } catch { return initial(); }
};
const state = load();
const save = () => {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable: memory only */ }
};

const latency = () => new Promise((r) => setTimeout(r, 150 + Math.random() * 250));
const ok = async (data) => { await latency(); return { data }; };
const fail = async (status, error, message) => {
  await latency();
  return Promise.reject({ status, message, data: { error, message } });
};

const desiredReplicas = (depth) => (depth <= 0 ? 0 : Math.min(MAX_REPLICAS, Math.max(1, Math.ceil(depth / THRESHOLD))));

export const healthCheck = () => ok({
  status: 'degraded',
  mode: 'demo',
  standalone: true,
  rabbitmq: { connected: false },
  kubernetes: { connected: false },
  keda: { connected: false },
  ml_service: { enabled: true, available: false, recorded: true },
});

export const getMetrics = () => ok({
  timestamp: new Date().toISOString(),
  queue_depth: state.queueDepth,
  consumer_count: 0,
  pod_count: 0,
  ready_pod_count: 0,
  desired_replicas: desiredReplicas(state.queueDepth),
  message_rate: 0,
  data_source: 'simulated',
  desired_replicas_source: 'estimate',
  queue_threshold: THRESHOLD,
});

export const runRCA = () => {
  if (state.queueDepth === 0) {
    return fail(400, 'NO_WORKLOAD', 'No active workload detected. Generate a workload first, then run RCA.');
  }
  const now = new Date().toISOString();
  const result = { ...scenarios[state.next % scenarios.length], detected_at: now, timestamp: now };
  state.next += 1;
  state.history = [...state.history, result].slice(-HISTORY_LIMIT);
  save();
  return ok(result);
};

export const getLatestRCA = () => (state.history.length
  ? ok(state.history[state.history.length - 1])
  : fail(404, 'NOT_FOUND', 'No RCA results yet'));

export const getRCAHistory = () => ok([...state.history]);

export const getRCAStats = () => {
  const h = state.history;
  if (!h.length) return ok({ total_analyses: 0 });
  const count = (cause) => h.filter((r) => r.root_cause === cause).length;
  const avg = h.reduce((sum, r) => sum + (r.final_confidence || 0), 0) / h.length;
  return ok({
    total_analyses: h.length,
    cold_starts: count('POD_COLD_START'),
    scheduling_delays: count('SCHEDULING_CONTENTION'),
    metric_lags: count('METRIC_PROPAGATION_LAG'),
    unknown: h.length - count('POD_COLD_START') - count('SCHEDULING_CONTENTION') - count('METRIC_PROPAGATION_LAG'),
    avg_confidence: Math.round(avg * 10000) / 10000,
  });
};

export const clearRCAHistory = () => { state.history = []; save(); return ok({ message: 'RCA history cleared' }); };

export const testRCA = () => fail(501, 'NOT_AVAILABLE', 'The test endpoint needs the RootLens API; it is not available in the browser demo.');

export const generateWorkload = ({ count, size } = {}) => {
  const errors = [];
  if (!(count > 0)) errors.push({ field: 'count', message: 'count must be greater than 0' });
  if (!(size > 0)) errors.push({ field: 'size', message: 'size must be greater than 0 bytes' });
  if (errors.length) return fail(400, 'VALIDATION_ERROR', 'Invalid request parameters');
  state.queueDepth += count;
  save();
  return ok({ data_source: 'simulated', message: `Simulated ${count} messages (browser demo, no backend connected)` });
};

export const purgeQueue = () => { state.queueDepth = 0; save(); return ok({ message: 'Simulated queue cleared (browser demo)' }); };

// For tests
export const resetDemoState = () => { Object.assign(state, initial()); save(); };
