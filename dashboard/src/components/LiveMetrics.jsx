import React, { useCallback, useState } from 'react';
import {
  Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { getMetrics } from '../services/api';
import usePolling from '../hooks/usePolling';
import { Widget, Notice, Segmented, Badge, Spinner, EmptyState } from './ui';
import { IconDownload, IconQueue, IconCube, IconLayers, IconActivity } from './ui/icons';
import { timeOf } from '../lib/rca';
import '../styles/pages.css';

const POLL_MS = 2000;
const HISTORY_POINTS = 30;

const axis = { stroke: 'var(--border)', tick: { fill: 'var(--text-3)', fontSize: 11 }, tickLine: false };

const ChartTooltip = ({ active, payload, label, series }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-time">{label}</div>
      {series.map((s) => {
        const p = payload.find((x) => x.dataKey === s.key);
        if (!p) return null;
        return (
          <div className="chart-tooltip-row" key={s.key}>
            <span className={`legend-line ${s.dashed ? 'dashed' : ''}`} />
            {s.label}
            <strong>{Number(p.value).toLocaleString()}{s.unit || ''}</strong>
          </div>
        );
      })}
    </div>
  );
};

const grid = <CartesianGrid stroke="var(--grid)" vertical={false} />;
const cursor = { stroke: 'var(--border-strong)', strokeWidth: 1 };

const Stat = ({ icon, label, value, unit, meta }) => (
  <div className="card stat">
    <div className="stat-label">{icon}{label}</div>
    <div className="stat-value">{value}{unit && <small>{unit}</small>}</div>
    {meta && <div className="stat-meta">{meta}</div>}
  </div>
);

const LiveMetrics = () => {
  const [history, setHistory] = useState([]);
  const [view, setView] = useState('charts');

  const fetchMetrics = useCallback(async () => {
    const data = (await getMetrics()).data;
    setHistory((prev) => [...prev, {
      time: timeOf(data.timestamp),
      queueDepth: data.queue_depth,
      readyPods: data.ready_pod_count ?? data.pod_count,
      desiredReplicas: data.desired_replicas,
      messageRate: parseFloat((data.message_rate ?? 0).toFixed(2)),
    }].slice(-HISTORY_POINTS));
    return data;
  }, []);

  const { data: metrics, error, loading } = usePolling(fetchMetrics, POLL_MS);

  const exportCSV = () => {
    const header = ['Time', 'Queue Depth', 'Ready Pods', 'Desired Replicas', 'Message Rate'];
    const rows = history.map((r) => [r.time, r.queueDepth, r.readyPods, r.desiredReplicas, r.messageRate]);
    const blob = new Blob([[header, ...rows].map((r) => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: `rootlens-metrics-${new Date().toISOString().slice(0, 19)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !metrics) {
    return <div className="card"><EmptyState icon={<Spinner />} title="Loading metrics" /></div>;
  }
  if (!metrics) {
    return (
      <Notice tone="bad" title="Metrics unavailable">
        The API server could not be reached{error?.message ? ` (${error.message})` : ''}. Check that it is running and that
        REACT_APP_API_URL points to it.
      </Notice>
    );
  }

  const threshold = metrics.queue_threshold || 50;
  const simulated = metrics.data_source !== 'live';

  return (
    <div className="page">
      <div className="page-toolbar">
        <span className="toolbar-meta">
          <span className={`dot ${error ? 'dot-bad' : 'dot-live'}`} />
          {error ? `Connection lost: ${error.message}` : `Live · every ${POLL_MS / 1000}s · last ${history.length} samples`}
        </span>
        {simulated && <Badge tone="warn">Simulated data</Badge>}
        <span className="spacer" />
        <Segmented label="View" value={view} onChange={setView}
          options={[{ value: 'charts', label: 'Charts' }, { value: 'table', label: 'Table' }]} />
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCSV} disabled={!history.length}>
          <IconDownload />Export CSV
        </button>
      </div>

      <div className="grid grid-4">
        <Stat icon={<IconQueue />} label="Queue depth" value={metrics.queue_depth.toLocaleString()} unit=" msgs"
          meta={`${metrics.consumer_count ?? 0} consumers attached`} />
        <Stat icon={<IconCube />} label="Ready pods" value={`${metrics.ready_pod_count ?? 0} / ${metrics.pod_count ?? 0}`}
          meta="ready / total consumer pods" />
        <Stat icon={<IconLayers />} label="Desired replicas" value={metrics.desired_replicas}
          meta={metrics.desired_replicas_source === 'keda' ? 'from KEDA' : `estimated: queue depth ÷ ${threshold}`} />
        <Stat icon={<IconActivity />} label="Message rate" value={(metrics.message_rate ?? 0).toFixed(1)} unit=" msg/s"
          meta="publish rate" />
      </div>

      {view === 'table' ? (
        <Widget title="Samples" subtitle="Newest first" flush>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Time</th><th className="num">Queue depth</th><th className="num">Ready pods</th><th className="num">Desired replicas</th><th className="num">Message rate</th></tr></thead>
              <tbody>
                {[...history].reverse().map((r, i) => (
                  <tr key={`${r.time}-${i}`}>
                    <td>{r.time}</td><td className="num">{r.queueDepth.toLocaleString()}</td><td className="num">{r.readyPods}</td>
                    <td className="num">{r.desiredReplicas}</td><td className="num">{r.messageRate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Widget>
      ) : (
        <>
          <div className="grid grid-2">
            <Widget title="Queue depth" subtitle="Messages waiting in the queue">
              <div className="chart">
                <ResponsiveContainer>
                  <AreaChart data={history} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="queueFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--series-1)" stopOpacity={0.22} />
                        <stop offset="100%" stopColor="var(--series-1)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    {grid}
                    <XAxis dataKey="time" {...axis} minTickGap={40} />
                    <YAxis {...axis} axisLine={false} width={48} allowDecimals={false} />
                    <Tooltip cursor={cursor} content={<ChartTooltip series={[{ key: 'queueDepth', label: 'Queue depth' }]} />} />
                    <Area type="monotone" dataKey="queueDepth" stroke="var(--series-1)" strokeWidth={2}
                      fill="url(#queueFill)" isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Widget>

            <Widget title="Replicas" subtitle="Ready pods against KEDA's target"
              action={<div className="chart-legend"><span><i className="legend-line" />Ready</span><span><i className="legend-line dashed" />Desired</span></div>}>
              <div className="chart">
                <ResponsiveContainer>
                  <LineChart data={history} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    {grid}
                    <XAxis dataKey="time" {...axis} minTickGap={40} />
                    <YAxis {...axis} axisLine={false} width={48} allowDecimals={false} />
                    <Tooltip cursor={cursor} content={<ChartTooltip series={[
                      { key: 'readyPods', label: 'Ready' }, { key: 'desiredReplicas', label: 'Desired', dashed: true },
                    ]} />} />
                    <Line type="stepAfter" dataKey="desiredReplicas" stroke="var(--reference)" strokeWidth={1.5}
                      strokeDasharray="6 4" dot={false} isAnimationActive={false} />
                    <Line type="stepAfter" dataKey="readyPods" stroke="var(--series-1)" strokeWidth={2}
                      dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Widget>
          </div>

          <Widget title="Message rate" subtitle="Messages published per second">
            <div className="chart" style={{ height: 220 }}>
              <ResponsiveContainer>
                <LineChart data={history} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  {grid}
                  <XAxis dataKey="time" {...axis} minTickGap={40} />
                  <YAxis {...axis} axisLine={false} width={48} />
                  <Tooltip cursor={cursor} content={<ChartTooltip series={[{ key: 'messageRate', label: 'Rate', unit: ' msg/s' }]} />} />
                  <Line type="monotone" dataKey="messageRate" stroke="var(--series-1)" strokeWidth={2}
                    dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Widget>
        </>
      )}
    </div>
  );
};

export default LiveMetrics;
