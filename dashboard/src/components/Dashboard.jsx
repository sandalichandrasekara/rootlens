import React from 'react';
import { Link } from 'react-router-dom';
import { getMetrics, getRCAHistory } from '../services/api';
import { useHealth } from '../context/HealthContext';
import usePolling from '../hooks/usePolling';
import { Widget, Badge, Notice, Meter, EmptyState } from './ui';
import {
  IconServer, IconCube, IconQueue, IconBrain, IconArrowRight, IconSearch,
} from './ui/icons';
import {
  rootCauseLabel, subCauseLabel, isDetermined, pct, timeOf, DATA_SOURCES, explainerStatus,
} from '../lib/rca';
import '../styles/pages.css';

const serviceStates = (health, reachable, loading) => {
  if (loading && !health) {
    const pending = { state: 'Checking…', dot: 'pending' };
    return { api: pending, k8s: pending, mq: pending, ml: pending };
  }
  if (!reachable) {
    const unknown = { state: 'Unknown', dot: 'pending', detail: 'API not reachable' };
    return { api: { state: 'Unreachable', dot: 'bad', detail: 'Check REACT_APP_API_URL and CORS' }, k8s: unknown, mq: unknown, ml: unknown };
  }
  const ml = health.ml_service || {};
  if (health.standalone) {
    return {
      api: { state: 'Not deployed', dot: 'warn', detail: 'Running in your browser' },
      k8s: { state: 'Not connected', dot: 'warn', detail: 'Pod timings are simulated' },
      mq: { state: 'Not connected', dot: 'warn', detail: 'Queue depth is simulated' },
      ml: { state: 'Recorded', dot: 'warn', detail: 'Results captured from the real explainers' },
    };
  }
  return {
    api: { state: health.status === 'healthy' ? 'Healthy' : 'Degraded', dot: health.status === 'healthy' ? 'ok' : 'warn', detail: health.mode === 'live' ? 'Live mode' : 'Demo mode' },
    k8s: health.kubernetes?.connected
      ? { state: 'Connected', dot: 'ok', detail: health.keda?.connected ? 'KEDA ScaledObject readable' : 'KEDA not readable' }
      : { state: 'Not connected', dot: 'warn', detail: 'Pod timings are simulated' },
    mq: health.rabbitmq?.connected
      ? { state: 'Connected', dot: 'ok', detail: 'Queue depth is live' }
      : { state: 'Not connected', dot: 'warn', detail: 'Queue depth is simulated' },
    ml: !ml.enabled
      ? { state: 'Disabled', dot: 'warn', detail: 'Rule engine only' }
      : ml.available
        ? { state: 'Available', dot: 'ok', detail: 'Sub-cause explainers loaded' }
        : { state: 'Unavailable', dot: 'bad', detail: 'Falling back to rule engine' },
  };
};

const Service = ({ icon, name, s }) => (
  <div className="card service">
    <div className="service-icon">{icon}</div>
    <div>
      <div className="service-name">{name}</div>
      <div className="service-state"><span className={`dot dot-${s.dot}`} />{s.state}</div>
      {s.detail && <div className="service-detail">{s.detail}</div>}
    </div>
  </div>
);

const LatestDiagnosis = ({ result }) => {
  if (!result) {
    return (
      <EmptyState icon={<IconSearch />} title="No diagnosis yet"
        action={<Link to="/workload" className="btn btn-primary btn-sm">Generate a workload</Link>}>
        Publish a message spike, then run an analysis to see why scaling was slow.
      </EmptyState>
    );
  }
  const source = DATA_SOURCES[result.data_source];
  const status = explainerStatus(result.method_agreement);
  return (
    <div className="diagnosis">
      <div>
        <div className="diagnosis-eyebrow">Root cause · {timeOf(result.detected_at)}</div>
        <div className="diagnosis-cause">{rootCauseLabel(result.root_cause)}</div>
        {result.root_cause !== 'UNKNOWN' && (
          <div className="diagnosis-sub">
            Sub-cause: <strong>{isDetermined(result) ? subCauseLabel(result.sub_cause) : 'Undetermined'}</strong>
          </div>
        )}
      </div>
      <div>
        <div className="confidence-big">
          <span className="stat-value">{pct(result.final_confidence)}</span>
          <span className="muted">final confidence</span>
        </div>
        <Meter value={result.final_confidence} label="Final confidence" />
      </div>
      <div className="diagnosis-badges">
        {source && <Badge tone={source.tone}>{source.label}</Badge>}
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
    </div>
  );
};

const Dashboard = () => {
  const { health, reachable, loading } = useHealth();
  const metrics = usePolling(async () => (await getMetrics()).data, 5000);
  const history = usePolling(async () => (await getRCAHistory()).data, 10000);
  const s = serviceStates(health, reachable, loading);
  const latest = history.data?.length ? history.data[history.data.length - 1] : null;
  const m = metrics.data;

  return (
    <div className="page">
      {reachable && health?.standalone && (
        <Notice tone="warn" title="Browser demo">
          This deployment has no backend. Workloads fill a simulated queue in your browser, and analyses replay
          results recorded from the real RootLens engine and explainers. Every result is labelled simulated;
          see the <Link to="/docs">docs</Link> to run the full system.
        </Notice>
      )}
      {reachable && health?.mode === 'demo' && !health.standalone && (
        <Notice tone="warn" title="Demo mode">
          No Kubernetes cluster or RabbitMQ is connected, so workloads and analyses use simulated data.
          Every simulated result is labelled.
        </Notice>
      )}

      <div className="grid grid-4">
        <Service icon={<IconServer />} name="API server" s={s.api} />
        <Service icon={<IconCube />} name="Kubernetes" s={s.k8s} />
        <Service icon={<IconQueue />} name="RabbitMQ" s={s.mq} />
        <Service icon={<IconBrain />} name="ML explainer" s={s.ml} />
      </div>

      <div className="grid grid-main-side">
        <Widget title="Latest diagnosis"
          action={latest && <Link to="/analysis" className="btn btn-ghost btn-sm">Details <IconArrowRight /></Link>}>
          <LatestDiagnosis result={latest} />
        </Widget>

        <Widget title="Scaling state" subtitle={m ? `Updated ${timeOf(m.timestamp)}` : 'Waiting for data'}
          action={<Link to="/metrics" className="btn btn-ghost btn-sm">Live <IconArrowRight /></Link>}>
          {m ? (
            <dl className="kv">
              <dt>Queue depth</dt><dd>{m.queue_depth.toLocaleString()} msgs</dd>
              <dt>Ready pods</dt><dd>{m.ready_pod_count ?? 0} / {m.pod_count ?? 0}</dd>
              <dt>Desired replicas</dt><dd>{m.desired_replicas}</dd>
              <dt>Threshold</dt><dd>{m.queue_threshold || 50} msgs / replica</dd>
              <dt>Source</dt><dd>{m.data_source === 'live' ? 'Live' : 'Simulated'}</dd>
            </dl>
          ) : (
            <p className="caption">{metrics.error ? `Could not load metrics: ${metrics.error.message}` : 'Loading…'}</p>
          )}
        </Widget>
      </div>

      <div>
        <h2 className="section-title">Diagnose a scaling delay</h2>
        <div className="steps">
          <Link to="/workload" className="card step">
            <span className="step-num">1</span>
            <div><h3>Generate a workload</h3><p>Publish a message spike so KEDA scales the consumers.</p></div>
            <span className="step-arrow"><IconArrowRight /></span>
          </Link>
          <Link to="/metrics" className="card step">
            <span className="step-num">2</span>
            <div><h3>Watch it scale</h3><p>Follow queue depth and ready vs desired replicas.</p></div>
            <span className="step-arrow"><IconArrowRight /></span>
          </Link>
          <Link to="/analysis" className="card step">
            <span className="step-num">3</span>
            <div><h3>Run root cause analysis</h3><p>See which delay dominated, and why.</p></div>
            <span className="step-arrow"><IconArrowRight /></span>
          </Link>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
