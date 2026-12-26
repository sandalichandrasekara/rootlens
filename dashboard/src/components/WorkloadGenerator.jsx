import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { generateWorkload, purgeQueue, getMetrics } from '../services/api';
import { useHealth } from '../context/HealthContext';
import { Widget, Segmented, Notice, Sheet, Spinner } from './ui';
import { IconBolt, IconTrash, IconCheck, IconAlert, IconArrowRight } from './ui/icons';
import '../styles/pages.css';

const PRESETS = [
  { value: 100, label: 'Small · 100' },
  { value: 500, label: 'Medium · 500' },
  { value: 2000, label: 'Large · 2,000' },
  { value: 10000, label: 'Max · 10,000' },
];
const COUNT = { min: 1, max: 10000 };
const SIZE = { min: 512, max: 10000 };
const clamp = (v, { min, max }) => Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));

const RangeField = ({ id, label, hint, value, onChange, bounds, step, unit }) => {
  const safe = clamp(value, bounds);
  return (
  <div className="param">
    <label className="field-label" htmlFor={id}>{label}<span className="field-hint">{hint}</span></label>
    <div className="param-row">
      <input className="range" type="range" min={bounds.min} max={bounds.max} step={step} value={safe}
        style={{ '--pct': `${((safe - bounds.min) / (bounds.max - bounds.min)) * 100}%` }}
        onChange={(e) => onChange(Number(e.target.value))} aria-label={`${label} slider`} />
      <input id={id} className="input" type="number" min={bounds.min} max={bounds.max} value={value}
        onChange={(e) => onChange(e.target.value === '' ? '' : parseInt(e.target.value, 10))}
        onBlur={() => onChange(safe)}
        aria-describedby={`${id}-unit`} />
      <span id={`${id}-unit`} className="muted" style={{ width: 64 }}>{unit}</span>
    </div>
  </div>
  );
};

const WorkloadGenerator = () => {
  const { health } = useHealth();
  const [count, setCount] = useState(500);
  const [size, setSize] = useState(1024);
  const [busy, setBusy] = useState(null);
  const [toast, setToast] = useState(null);
  const [confirmPurge, setConfirmPurge] = useState(false);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const safeCount = clamp(count, COUNT);
  const safeSize = clamp(size, SIZE);
  const totalKB = (safeCount * safeSize) / 1024;
  const payload = totalKB >= 1024 ? `${(totalKB / 1024).toFixed(2)} MB` : `${totalKB.toFixed(0)} KB`;
  const [threshold, setThreshold] = useState(50);
  useEffect(() => {
    // The ScaledObject's real threshold, when the API can read it.
    getMetrics().then((r) => { if (r.data?.queue_threshold) setThreshold(r.data.queue_threshold); }).catch(() => {});
  }, []);
  const expectedReplicas = Math.min(10, Math.max(1, Math.ceil(safeCount / threshold)));

  const generate = async () => {
    setBusy('generate');
    try {
      const res = await generateWorkload({ count: safeCount, size: safeSize, mode: 'spike' });
      setToast({ tone: 'ok', message: res.data.message || 'Workload published' });
    } catch (e) {
      setToast({ tone: 'bad', message: `Failed to generate workload: ${e.message}` });
    } finally {
      setBusy(null);
    }
  };

  const purge = async () => {
    setConfirmPurge(false);
    setBusy('purge');
    try {
      const res = await purgeQueue();
      setToast({ tone: 'ok', message: res.data.message || 'Queue purged' });
    } catch (e) {
      setToast({ tone: 'bad', message: `Failed to purge queue: ${e.message}` });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page">
      {health?.mode === 'demo' && (
        <Notice tone="warn" title={health.standalone ? 'Browser demo' : 'Demo mode'}>
          {health.standalone
            ? 'No backend is deployed, so messages only fill a simulated queue in your browser; no pods scale.'
            : 'RabbitMQ is not connected, so messages are simulated: queue depth changes, but no pods scale.'}
        </Notice>
      )}

      <div className="grid grid-main-side">
        <Widget title="Message spike" subtitle="Published to the RabbitMQ queue KEDA watches">
          <div className="grid" style={{ gap: 24 }}>
            <div className="param">
              <span className="field-label">Preset</span>
              <div className="presets">
                <Segmented label="Message count preset" value={safeCount} onChange={setCount} options={PRESETS} />
              </div>
            </div>
            <RangeField id="message-count" label="Message count" hint="1 – 10,000" value={count} onChange={setCount}
              bounds={COUNT} step={safeCount >= 1000 ? 100 : 10} unit="messages" />
            <RangeField id="message-size" label="Message size" hint="512 – 10,000 bytes" value={size} onChange={setSize}
              bounds={SIZE} step={256} unit="bytes" />
            <div className="summary-strip">
              <span>Total payload <strong>~{payload}</strong></span>
              <span>Expected replicas <strong>{expectedReplicas}</strong> <span className="muted">(÷ {threshold} per replica, max 10)</span></span>
            </div>
            <div className="actions-row">
              <button type="button" className="btn btn-primary btn-lg" onClick={generate} disabled={Boolean(busy)}>
                {busy === 'generate' ? <Spinner /> : <IconBolt />}{busy === 'generate' ? 'Publishing…' : 'Generate workload'}
              </button>
              <button type="button" className="btn btn-danger btn-lg" onClick={() => setConfirmPurge(true)} disabled={Boolean(busy)}>
                <IconTrash />Purge queue
              </button>
            </div>
          </div>
        </Widget>

        <Widget title="What happens next">
          <ol className="timeline">
            <li><strong>Queue fills</strong>Depth crosses KEDA's threshold; RootLens records the breach time.</li>
            <li><strong>KEDA scales out</strong>The HPA raises desired replicas and new pods are created.</li>
            <li><strong>Pods start</strong>Each pod is scheduled, pulls its image and becomes ready.</li>
            <li><strong>Diagnose</strong>Run root cause analysis to see which delay dominated.</li>
          </ol>
          <div style={{ marginTop: 18 }}>
            <Link to="/metrics" className="btn btn-secondary btn-sm btn-block">Watch live metrics <IconArrowRight /></Link>
          </div>
        </Widget>
      </div>

      <Sheet open={confirmPurge} onClose={() => setConfirmPurge(false)} labelledBy="purge-title">
        <div className="confirm">
          <div className="empty-icon" style={{ margin: '0 auto 12px', background: 'var(--bad-bg)', color: 'var(--bad)' }}><IconTrash /></div>
          <h2 id="purge-title">Purge the queue?</h2>
          <p>All pending messages are deleted and KEDA will scale the consumers back down.</p>
          <div className="actions-row">
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmPurge(false)}>Cancel</button>
            <button type="button" className="btn btn-danger-solid" onClick={purge}>Purge queue</button>
          </div>
        </div>
      </Sheet>

      {toast && (
        <div className={`toast toast-${toast.tone}`} role="status">
          {toast.tone === 'ok' ? <IconCheck /> : <IconAlert />}{toast.message}
        </div>
      )}
    </div>
  );
};

export default WorkloadGenerator;
