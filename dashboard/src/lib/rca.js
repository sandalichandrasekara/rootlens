// Display vocabulary for API values (pkg/types and the ML explainers' classes).

export const ROOT_CAUSES = {
  POD_COLD_START: { label: 'Pod Cold Start', short: 'Cold start' },
  SCHEDULING_CONTENTION: { label: 'Scheduling Contention', short: 'Scheduling' },
  METRIC_PROPAGATION_LAG: { label: 'Metric Propagation Lag', short: 'Metric lag' },
  UNKNOWN: { label: 'No scaling delay detected', short: 'None' },
};

export const SUB_CAUSES = {
  // Cold start
  image_pull_latency: 'Image Pull Latency',
  init_container_delay: 'Init Container Delay',
  readiness_probe_failure: 'Readiness Probe Failure',
  container_runtime_slow: 'Container Runtime Slow',
  registry_timeout: 'Registry Timeout',
  // Scheduling
  taint_conflict: 'Taint Conflict',
  resource_quota_exceeded: 'Resource Quota Exceeded',
  node_affinity_mismatch: 'Node Affinity Mismatch',
  pdb_violation: 'PDB Violation',
  insufficient_resources: 'Insufficient Resources',
  // Metric propagation
  keda_polling_delay: 'KEDA Polling Delay',
  metrics_server_lag: 'Metrics Server Lag',
  hpa_sync_delay: 'HPA Sync Delay',
  prometheus_scrape_gap: 'Prometheus Scrape Gap',
};

// method_agreement values from the engine
export const EXPLAINER_STATUS = {
  explainer_success: { label: 'ML explainer agreed', tone: 'ok' },
  explainer_fallback: { label: 'Low ML confidence', tone: 'warn' },
  ml_unavailable: { label: 'ML unavailable', tone: 'warn' },
  ml_disabled: { label: 'ML disabled', tone: undefined },
  no_scaling_detected: { label: 'No scaling detected', tone: undefined },
};

export const DATA_SOURCES = {
  live: { label: 'Live cluster', tone: 'ok' },
  simulated: {
    label: 'Simulated data',
    tone: 'warn',
    detail: 'No cluster is connected, so this analysis ran on a simulated scale-up. It demonstrates the pipeline, not a real cluster.',
  },
  synthetic: {
    label: 'Synthetic test',
    tone: 'info',
    detail: 'This analysis ran on delays supplied to the test endpoint.',
  },
};

export const DELAYS = [
  { key: 'cold_start', label: 'Cold start', span: 'Scheduled → Ready', cause: 'POD_COLD_START' },
  { key: 'scheduling', label: 'Scheduling', span: 'Created → Scheduled', cause: 'SCHEDULING_CONTENTION' },
  { key: 'metric_lag', label: 'Metric propagation', span: 'Queue breach → Pod created', cause: 'METRIC_PROPAGATION_LAG' },
];

export const rootCauseLabel = (v) => ROOT_CAUSES[v]?.label || v || 'Unknown';
export const subCauseLabel = (v) => SUB_CAUSES[v] || (v ? v.replace(/_/g, ' ') : '—');
export const explainerStatus = (v) => EXPLAINER_STATUS[v] || { label: v || 'Unknown' };

export const pct = (v, digits = 1) => `${((v || 0) * 100).toFixed(digits)}%`;
export const seconds = (v) => `${(v || 0).toFixed(1)}s`;
export const humanize = (s) => (s || '').replace(/_/g, ' ');

export const isDetermined = (r) => Boolean(r?.sub_cause) && r.sub_cause !== 'undetermined' && r.sub_cause !== 'ml_unavailable';
// ML contributed to the final score whenever it returned a confidence,
// including below the 50% "undetermined" cut-off.
export const mlContributed = (r) => (r?.ml_confidence || 0) > 0;

export const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const dateTimeOf = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' }) : '—');

export const REPO_URL = 'https://github.com/sandalichandrasekara/rootlens';
export const AUDIT_URL = `${REPO_URL}/blob/main/docs/ACCURACY_AUDIT.md`;
