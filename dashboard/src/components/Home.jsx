import React from 'react';
import { Link } from 'react-router-dom';
import SiteLayout from './site/SiteLayout';
import Logo from './ui/Logo';
import { Badge, Meter } from './ui';
import {
  IconFlask, IconArrowRight, IconGithub, IconCube, IconClock, IconActivity, IconQueue, IconSearch,
  IconBrain, IconOverview, IconBolt, IconLayers,
} from './ui/icons';
import { REPO_URL, AUDIT_URL } from '../lib/rca';

const CAUSES = [
  {
    icon: <IconCube />, title: 'Pod cold start', formula: 'Ready − Scheduled',
    text: 'The pod is placed but slow to serve: image pulls, init containers, slow runtimes or failing readiness probes.',
  },
  {
    icon: <IconClock />, title: 'Scheduling contention', formula: 'Scheduled − Created',
    text: 'The pod exists but no node will take it: insufficient resources, taints, affinity rules or quota.',
  },
  {
    icon: <IconActivity />, title: 'Metric propagation lag', formula: 'First pod − Queue breach',
    text: 'The queue crossed KEDA’s threshold, but the scale-out decision arrived late: polling and sync intervals.',
  },
];

const STEPS = [
  { icon: <IconQueue />, title: 'Collect', text: 'Queue depth from RabbitMQ, pod lifecycle and events from Kubernetes, configuration from the KEDA ScaledObject.' },
  { icon: <IconClock />, title: 'Measure', text: 'Each new pod’s timeline is split into the three delays and compared with its threshold.' },
  { icon: <IconSearch />, title: 'Classify', text: 'A rule engine names the dominant delay as the root cause.' },
  { icon: <IconBrain />, title: 'Explain', text: 'A category-specific RandomForest proposes the sub-cause, with its probability and the model’s measured accuracy.' },
];

const RESULTS = [
  { model: 'Cold start', acc: '89.4%', ci: '77–95%', n: 47, status: <Badge tone="ok">Generalises</Badge>, note: 'Weakest on registry timeouts (60% recall).' },
  { model: 'Scheduling', acc: '100%', ci: '93–100%', n: 50, status: <Badge tone="warn">Separable by design</Badge>, note: 'Classes differ by fixed pod specs, so the score does not show generalisation.' },
  { model: 'Metric propagation', acc: '100%', ci: '91–100%', n: 40, status: <Badge tone="warn">Experimental</Badge>, note: 'Three of four sub-causes were not actually induced during data collection.' },
];

const Preview = () => (
  <div className="preview" aria-label="Illustrative dashboard preview">
    <div className="preview-frame">
      <div className="preview-side" aria-hidden="true">
        <div className="brand-row"><Logo size={20} light />RootLens</div>
        <span className="item"><IconOverview />Overview</span>
        <span className="item"><IconBolt />Workloads</span>
        <span className="item"><IconActivity />Live Metrics</span>
        <span className="item on"><IconSearch />Root Cause</span>
      </div>
      <div className="preview-main" style={{ position: 'relative' }}>
        <span className="preview-label">Illustrative example</span>
        <div className="card">
          <div className="diagnosis-eyebrow" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Root cause</div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 20, letterSpacing: '-.02em', margin: '4px 0 12px' }}>Pod Cold Start</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 8 }}>
            <span style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-.03em' }}>72.8%</span>
            <span style={{ color: 'var(--text-3)', fontSize: 12 }}>final confidence</span>
          </div>
          <Meter value={0.728} label="Example confidence" />
          <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
            <Badge tone="ok">ML explainer agreed</Badge>
          </div>
        </div>
        <div className="card">
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 14 }}>Measured delays</div>
          {[['Cold start', 35, 2, true], ['Scheduling', 5, 1, false], ['Metric propagation', 20, 5, false]].map(([name, v, th, dom]) => (
            <div key={name} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 44px', gap: 10, alignItems: 'center', marginBottom: 12, fontSize: 12 }}>
              <span style={{ fontWeight: 600 }}>{name}</span>
              <div className="delay-track" style={{ height: 16 }}>
                <div className="delay-bar" style={{ width: `${(v / 40) * 100}%`, top: 3, bottom: 3, background: dom ? 'var(--series-1)' : 'var(--blue-300)' }} />
                <div className="delay-threshold" style={{ left: `${(th / 40) * 100}%` }} />
              </div>
              <span style={{ textAlign: 'right', fontWeight: 650 }}>{v}.0s</span>
            </div>
          ))}
          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>Sub-cause: <strong style={{ color: 'var(--text)' }}>Image Pull Latency</strong></div>
        </div>
      </div>
    </div>
  </div>
);

const Home = () => (
  <SiteLayout darkHero>
    <section className="hero">
      <div className="site-container">
        <div className="hero-inner reveal">
          <span className="hero-chip"><IconFlask />Research prototype · KEDA autoscaling</span>
          <h1>Find out <em>why</em> your pods scaled slowly</h1>
          <p className="hero-lead">
            RootLens measures every step between a queue spike and a ready pod, names the delay that dominated,
            and explains the likely sub-cause with a confidence you can check.
          </p>
          <div className="hero-actions">
            <Link to="/dashboard" className="btn btn-primary btn-lg">Open the dashboard <IconArrowRight /></Link>
            <a href={REPO_URL} className="btn btn-secondary btn-lg" target="_blank" rel="noopener noreferrer"><IconGithub />View source</a>
          </div>
        </div>
      </div>
      <Preview />
    </section>

    <section className="site-section">
      <div className="site-container">
        <div className="section-head">
          <span className="eyebrow">Three delays, one diagnosis</span>
          <h2>Every slow scale-out has a dominant delay</h2>
          <p>RootLens splits each new pod’s timeline into three measured intervals. The largest one above its threshold is the root cause.</p>
        </div>
        <div className="cards-3">
          {CAUSES.map((c) => (
            <div key={c.title} className="feature">
              <div className="feature-icon">{c.icon}</div>
              <h3>{c.title}</h3>
              <p>{c.text}</p>
              <code>{c.formula}</code>
            </div>
          ))}
        </div>
      </div>
    </section>

    <section className="site-section tint">
      <div className="site-container">
        <div className="section-head">
          <span className="eyebrow">How it works</span>
          <h2>Rules for the cause, a model for the why</h2>
          <p>
            The rule engine is deterministic and auditable. The ML explainer adds a sub-cause, and the two are combined
            into one weighted confidence score that is shown with its formula.
          </p>
        </div>
        <div className="cards-4">
          {STEPS.map((s, i) => (
            <div key={s.title} className="feature">
              <span className="feature-step">STEP {i + 1}</span>
              <div className="feature-icon">{s.icon}</div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>

    <section className="site-section">
      <div className="site-container">
        <div className="section-head">
          <span className="eyebrow">Measured, not claimed</span>
          <h2>How accurate are the explainers?</h2>
          <p>Leave-one-out cross-validation on fault-injection runs from a single-node Minikube cluster, with 95% confidence intervals.</p>
        </div>
        <div className="card results">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Explainer</th><th className="num">Accuracy</th><th className="num">95% CI</th><th className="num">Runs</th><th>Status</th><th>Caveat</th></tr></thead>
              <tbody>
                {RESULTS.map((r) => (
                  <tr key={r.model}>
                    <td>{r.model}</td><td className="num">{r.acc}</td><td className="num">{r.ci}</td><td className="num">{r.n}</td>
                    <td>{r.status}</td><td>{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="caption" style={{ marginTop: 14 }}>
          Full method and limitations: <Link to="/research">Research</Link> · <a href={AUDIT_URL} target="_blank" rel="noopener noreferrer">Accuracy audit</a>
        </p>
      </div>
    </section>

    <section className="site-section tint">
      <div className="site-container">
        <div className="section-head center">
          <span className="eyebrow">Built with</span>
          <h2>Kubernetes-native, end to end</h2>
        </div>
        <div className="stack">
          {['Go', 'Kubernetes', 'KEDA', 'RabbitMQ', 'Python', 'scikit-learn', 'Flask', 'React', 'Prometheus'].map((t) => <span key={t}>{t}</span>)}
        </div>
      </div>
    </section>

    <section className="site-section">
      <div className="site-container">
        <div className="cta">
          <h2>Try it without a cluster</h2>
          <p>With no cluster connected, the dashboard runs in demo mode on simulated scale-ups, clearly labelled.</p>
          <div className="hero-actions" style={{ marginTop: 0 }}>
            <Link to="/dashboard" className="btn btn-primary btn-lg">Open the dashboard <IconArrowRight /></Link>
            <Link to="/docs" className="btn btn-secondary btn-lg" style={{ background: 'rgba(255,255,255,.1)', color: '#fff', borderColor: 'rgba(255,255,255,.25)', boxShadow: 'none' }}><IconLayers />Read the docs</Link>
          </div>
        </div>
      </div>
    </section>
  </SiteLayout>
);

export default Home;
