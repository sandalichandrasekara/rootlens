import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getRCAHistory, getRCAStats, runRCA, clearRCAHistory } from '../services/api';
import usePolling from '../hooks/usePolling';
import { Widget, Badge, Notice, Meter, EmptyState, Sheet, Spinner } from './ui';
import { IconPlay, IconTrash, IconSearch, IconChevronDown, IconArrowRight, IconCheck, IconInfo } from './ui/icons';
import {
  DELAYS, DATA_SOURCES, rootCauseLabel, subCauseLabel, explainerStatus, isDetermined, mlContributed,
  pct, seconds, humanize, timeOf, dateTimeOf, AUDIT_URL,
} from '../lib/rca';
import '../styles/pages.css';

const DelayBars = ({ result }) => {
  const d = result.delays;
  const rows = DELAYS.map((row) => ({
    ...row,
    value: d[`${row.key}_seconds`] || 0,
    threshold: d[`${row.key}_threshold_seconds`] || 0,
  }));
  const max = Math.max(1, ...rows.flatMap((r) => [r.value, r.threshold])) * 1.12;
  return (
    <div className="delays">
      {rows.map((r) => {
        const above = r.value >= r.threshold;
        return (
          <div key={r.key} className={`delay-row ${r.cause === result.root_cause ? 'is-dominant' : ''}`}>
            <div>
              <div className="delay-name">{r.label}</div>
              <div className="delay-span">{r.span}</div>
            </div>
            <div className="delay-track" title={`${r.label}: ${seconds(r.value)} (threshold ${r.threshold}s)`}>
              <div className="delay-bar" style={{ width: `${(r.value / max) * 100}%` }} />
              <div className="delay-threshold" style={{ left: `${(r.threshold / max) * 100}%` }}><span>{r.threshold}s</span></div>
            </div>
            <div className="delay-value">
              {seconds(r.value)}
              <small>{above ? 'above' : 'below'} threshold</small>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const ConfidenceBreakdown = ({ result }) => {
  const ruleWeight = result.rule_weight ?? 0.6;
  const mlWeight = result.ml_weight ?? 0.4;
  const ml = mlContributed(result);
  return (
    <div className="breakdown">
      <div className="breakdown-row">
        <span className="name">Rule engine{ml && <small>weight {ruleWeight}</small>}</span>
        <Meter value={result.rule_based_confidence} muted label="Rule-based confidence" />
        <span className="val">{pct(result.rule_based_confidence)}</span>
      </div>
      <div className="breakdown-row">
        <span className="name">ML explainer{ml && <small>weight {mlWeight}</small>}</span>
        {ml ? <Meter value={result.ml_confidence} muted label="ML confidence" /> : (
          <span className="caption">
            {result.method_agreement === 'ml_disabled' ? 'Disabled' : 'Unavailable'}: final score is the rule-based confidence
          </span>
        )}
        <span className="val">{ml ? pct(result.ml_confidence) : '—'}</span>
      </div>
      <div className="breakdown-row breakdown-total">
        <span className="name">Final score</span>
        <Meter value={result.final_confidence} label="Final confidence" />
        <span className="val">{pct(result.final_confidence)}</span>
      </div>
      <div className="formula">
        {ml
          ? `Rule ${pct(result.rule_based_confidence)} × ${ruleWeight} + ML ${pct(result.ml_confidence)} × ${mlWeight} = ${pct(result.final_confidence)}`
          : `Final score = rule-based confidence (${pct(result.rule_based_confidence)})`}
      </div>
    </div>
  );
};

const SubCause = ({ result }) => {
  const [open, setOpen] = useState(false);
  const determined = isDetermined(result);
  const probs = Object.entries(result.sub_cause_probabilities || {}).sort((a, b) => b[1] - a[1]);
  const features = result.sub_cause_explanation?.top_features || [];
  const quality = result.sub_cause_model_quality;

  if (result.sub_cause === 'ml_unavailable' || !result.sub_cause) {
    return <p className="caption">The ML explainer did not respond, so no sub-cause was classified. The root cause above comes from the rule engine.</p>;
  }

  return (
    <div className="grid grid-2" style={{ gap: 28, alignItems: 'start' }}>
    <div className="diagnosis">
      <div>
        <div className="diagnosis-eyebrow">{determined ? 'Sub-cause identified' : 'Sub-cause undetermined'}</div>
        <div className="diagnosis-cause" style={{ fontSize: 20 }}>
          {determined ? subCauseLabel(result.sub_cause) : 'No sub-cause reached 50% confidence'}
        </div>
      </div>

      {quality?.note && (
        <Notice tone={quality.loocv_accuracy >= 0.85 && !/Experimental|not show/i.test(quality.note) ? 'info' : 'warn'}
          title={quality.loocv_accuracy !== undefined ? `Model cross-validated accuracy ${pct(quality.loocv_accuracy)}` : 'About this model'}>
          {quality.note}{' '}
          <a href={AUDIT_URL} target="_blank" rel="noopener noreferrer">Accuracy audit</a>
        </Notice>
      )}

      {probs.length > 0 && (
        <div>
          <div className="section-title">Class probabilities</div>
          <div className="prob-list">
            {probs.map(([cause, p], i) => (
              <div key={cause} className={`prob-row ${i === 0 ? 'is-top' : ''}`}>
                <span className="name">{subCauseLabel(cause)}</span>
                <span className="val">{pct(p)}</span>
                <Meter value={p} muted={i !== 0} label={subCauseLabel(cause)} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>

    <div className="diagnosis">
      {determined && (result.sub_cause_recommendations || []).length > 0 && (
        <div>
          <div className="section-title">Targeted recommendations</div>
          <ul className="list">
            {result.sub_cause_recommendations.map((r) => <li key={r}><IconArrowRight />{r}</li>)}
          </ul>
        </div>
      )}

      {features.length > 0 && (
        <div>
          <button type="button" className="disclosure-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Model inputs <IconChevronDown />
          </button>
          {open && (
            <div className="disclosure-panel" style={{ marginTop: 10 }}>
              <div className="table-wrap card" style={{ boxShadow: 'none' }}>
                <table className="table">
                  <thead><tr><th>Feature</th><th className="num">Value</th><th className="num">Global importance</th></tr></thead>
                  <tbody>
                    {features.map((f) => (
                      <tr key={f.feature}><td>{humanize(f.feature)}</td><td className="num">{Number(f.value).toFixed(2)}</td><td className="num">{pct(f.importance)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="caption" style={{ marginTop: 8 }}>
                Importance is the model's global ranking, not a per-prediction attribution.
              </p>
            </div>
          )}
        </div>
      )}
      {!determined && (
        <p className="caption">No targeted recommendations: the model is not confident enough in any single sub-cause.</p>
      )}
    </div>
    </div>
  );
};

const RCAResults = () => {
  const [latest, setLatest] = useState(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const fetchAll = useCallback(async () => {
    const [h, s] = await Promise.all([getRCAHistory(), getRCAStats()]);
    return { history: h.data || [], stats: s.data };
  }, []);
  const { data, error: loadError, loading, refresh } = usePolling(fetchAll, 5000);
  const history = data?.history || [];
  const stats = data?.stats;

  useEffect(() => {
    if (data) setLatest(history.length ? history[history.length - 1] : null);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    setRunning(true);
    setRunError(null);
    try {
      const res = await runRCA();
      setLatest(res.data);
      await refresh();
    } catch (e) {
      setRunError(e.status ? e.message : 'Analysis failed: the API server is not reachable.');
    } finally {
      setRunning(false);
    }
  };

  const clear = async () => {
    setConfirmClear(false);
    try {
      await clearRCAHistory();
      setLatest(null);
      await refresh();
    } catch (e) {
      setRunError(`Could not clear history: ${e.message}`);
    }
  };

  const source = DATA_SOURCES[latest?.data_source];
  const status = latest && explainerStatus(latest.method_agreement);
  const noScaling = latest && (latest.root_cause === 'UNKNOWN' || latest.method_agreement === 'no_scaling_detected');

  return (
    <div className="page">
      <div className="page-toolbar">
        <button type="button" className="btn btn-primary" onClick={run} disabled={running}>
          {running ? <Spinner /> : <IconPlay />}{running ? 'Analysing…' : 'Run analysis'}
        </button>
        {history.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmClear(true)}>
            <IconTrash />Clear history
          </button>
        )}
        <span className="spacer" />
        {latest && <span className="toolbar-meta">Last run {dateTimeOf(latest.detected_at)}</span>}
      </div>

      {runError && <Notice tone="bad" title="Analysis failed">{runError}</Notice>}
      {loadError && <Notice tone="bad">Could not load analysis history: {loadError.message}</Notice>}

      {!latest && !loading && !loadError && (
        <div className="card">
          <EmptyState icon={<IconSearch />} title="No analyses yet"
            action={<Link to="/workload" className="btn btn-secondary btn-sm">Generate a workload</Link>}>
            Publish a message spike to trigger KEDA scaling, then run an analysis to see which delay dominated.
          </EmptyState>
        </div>
      )}

      {latest && source?.detail && <Notice tone={source.tone === 'warn' ? 'warn' : 'info'} title={source.label}>{source.detail}</Notice>}

      {latest && (
        <>
          <div className="grid grid-side-main">
            <Widget title="Diagnosis">
              <div className="diagnosis">
                <div>
                  <div className="diagnosis-eyebrow">Root cause</div>
                  <div className="diagnosis-cause">{rootCauseLabel(latest.root_cause)}</div>
                </div>
                {!noScaling && (
                  <div>
                    <div className="confidence-big">
                      <span className="stat-value">{pct(latest.final_confidence)}</span>
                      <span className="muted">final confidence</span>
                    </div>
                    <Meter value={latest.final_confidence} label="Final confidence" />
                  </div>
                )}
                <div className="diagnosis-badges">
                  {source && <Badge tone={source.tone}>{source.label}</Badge>}
                  <Badge tone={status.tone}>{status.label}</Badge>
                </div>
                {(latest.evidence || []).length > 0 && (
                  <div>
                    <div className="section-title">Evidence</div>
                    <ul className="list">{latest.evidence.map((e) => <li key={e}><IconCheck />{e}</li>)}</ul>
                  </div>
                )}
                {(latest.recommendations || []).length > 0 && (
                  <div>
                    <div className="section-title">Recommendations</div>
                    <ul className="list">{latest.recommendations.map((r) => <li key={r}><IconArrowRight />{r}</li>)}</ul>
                  </div>
                )}
              </div>
            </Widget>

            <div className="grid">
              {noScaling ? (
                <Widget title="No active scaling detected">
                  <Notice title="Nothing to diagnose yet">
                    Generate a workload and wait 10–15 seconds for KEDA to detect the queue spike and start
                    scaling pods, then run the analysis again.
                  </Notice>
                </Widget>
              ) : (
                <>
                  {latest.delays && (
                    <Widget title="Measured delays" subtitle="The largest delay above its threshold is the root cause">
                      <DelayBars result={latest} />
                    </Widget>
                  )}
                  <Widget title="Confidence breakdown">
                    <ConfidenceBreakdown result={latest} />
                  </Widget>
                </>
              )}
            </div>
          </div>

          {!noScaling && (
            <Widget title="Sub-cause" subtitle="Classified by the ML explainer for this root cause">
              <SubCause result={latest} />
            </Widget>
          )}
        </>
      )}

      <div className="grid grid-4">
        <div className="card stat">
          <div className="stat-label">Total analyses</div>
          <div className="stat-value">{stats?.total_analyses || 0}</div>
          <div className="stat-meta">stored in memory on the API</div>
        </div>
        <div className="card stat">
          <div className="stat-label">Average confidence</div>
          <div className="stat-value">{pct(stats?.avg_confidence)}</div>
          <div className="stat-meta">mean final confidence (not accuracy)</div>
        </div>
        <div className="card stat">
          <div className="stat-label">Most common cause</div>
          <div className="stat-value" style={{ fontSize: 20, paddingTop: 6 }}>{mostCommon(stats)}</div>
          <div className="stat-meta">across stored analyses</div>
        </div>
        <div className="card stat">
          <div className="stat-label">Cause split</div>
          <div className="stat-meta" style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.7 }}>
            Cold start <strong>{stats?.cold_starts || 0}</strong> · Scheduling <strong>{stats?.scheduling_delays || 0}</strong>
            <br />Metric lag <strong>{stats?.metric_lags || 0}</strong> · None <strong>{stats?.unknown || 0}</strong>
          </div>
        </div>
      </div>

      <Widget title="History" subtitle="Latest 10 analyses" flush>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Time</th><th>Root cause</th><th>Sub-cause</th><th className="num">Confidence</th><th>Source</th><th>Explainer</th></tr></thead>
            <tbody>
              {history.length === 0 && <tr><td colSpan={6} className="table-empty">No analyses yet</td></tr>}
              {history.slice(-10).reverse().map((r, i) => (
                <tr key={`${r.detected_at}-${i}`}>
                  <td>{timeOf(r.detected_at)}</td>
                  <td>{rootCauseLabel(r.root_cause)}</td>
                  <td>{isDetermined(r) ? subCauseLabel(r.sub_cause) : <span className="muted">{r.sub_cause ? 'Undetermined' : '—'}</span>}</td>
                  <td className="num">{r.final_confidence ? pct(r.final_confidence) : '—'}</td>
                  <td>{DATA_SOURCES[r.data_source]?.label || '—'}</td>
                  <td>{explainerStatus(r.method_agreement).label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Widget>

      <Sheet open={confirmClear} onClose={() => setConfirmClear(false)} labelledBy="clear-title">
        <div className="confirm">
          <div className="empty-icon" style={{ margin: '0 auto 12px', background: 'var(--bad-bg)', color: 'var(--bad)' }}><IconInfo /></div>
          <h2 id="clear-title">Clear analysis history?</h2>
          <p>This removes all {history.length} stored analyses from the API. It cannot be undone.</p>
          <div className="actions-row">
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmClear(false)}>Cancel</button>
            <button type="button" className="btn btn-danger-solid" onClick={clear}>Clear history</button>
          </div>
        </div>
      </Sheet>
    </div>
  );
};

const mostCommon = (stats) => {
  if (!stats?.total_analyses) return '—';
  const counts = [
    ['Cold start', stats.cold_starts], ['Scheduling', stats.scheduling_delays], ['Metric lag', stats.metric_lags],
  ].sort((a, b) => (b[1] || 0) - (a[1] || 0));
  return counts[0][1] ? counts[0][0] : 'None';
};

export default RCAResults;
