import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import SiteLayout from './site/SiteLayout';
import { Notice } from './ui';
import { REPO_URL } from '../lib/rca';

const SECTIONS = [
  ['quick-start', 'Quick start'],
  ['modes', 'Demo and live mode'],
  ['dashboard', 'Using the dashboard'],
  ['reading', 'Reading a diagnosis'],
  ['api', 'API reference'],
  ['config', 'Configuration'],
  ['deploy', 'Deploying the dashboard'],
  ['troubleshooting', 'Troubleshooting'],
];

const useActiveSection = (ids) => {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-80px 0px -65% 0px' }
    );
    ids.forEach((id) => { const el = document.getElementById(id); if (el) observer.observe(el); });
    return () => observer.disconnect();
  }, [ids]);
  return active;
};

const ids = SECTIONS.map(([id]) => id);

const Docs = () => {
  const active = useActiveSection(ids);
  return (
    <SiteLayout title="Docs">
      <section className="page-head">
        <div className="site-container">
          <span className="eyebrow">Documentation</span>
          <h1>Run and use RootLens</h1>
          <p>Start it locally in demo mode, connect it to a cluster, and read what a diagnosis tells you.</p>
        </div>
      </section>

      <div className="site-container docs-layout">
        <nav className="docs-toc" aria-label="On this page">
          <span>On this page</span>
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className={active === id ? 'is-active' : ''}>{label}</a>
          ))}
        </nav>

        <article className="prose">
          <h2 id="quick-start">Quick start</h2>
          <p>Three processes, no cluster required. Clone the <a href={REPO_URL} target="_blank" rel="noopener noreferrer">repository</a>, then:</p>
          <pre><code>{`# 1. ML explainer service (:5000)
cd ml-integration && pip install -r requirements.txt
gunicorn --bind :5000 predictor_service:app

# 2. API server (:8080)
make run

# 3. Dashboard (:3000)
cd dashboard && npm ci && npm start`}</code></pre>
          <p>For the full stack (RabbitMQ, ML service, API, dashboard, Prometheus and Grafana) use Docker Compose:</p>
          <pre><code>RABBITMQ_PASSWORD=change-me docker compose up --build</code></pre>

          <h2 id="modes">Demo and live mode</h2>
          <p>
            The API decides its mode at runtime. When both RabbitMQ and Kubernetes are reachable it runs in <strong>live
            mode</strong> and analyses real pods. Otherwise it runs in <strong>demo mode</strong>: workloads only change a
            simulated queue depth, and analyses use fixed, simulated scale-up timelines.
          </p>
          <Notice title="Simulated results are always labelled">
            Every metrics sample and analysis carries a <code>data_source</code> of <code>live</code>, <code>simulated</code> or
            <code>synthetic</code>. The dashboard shows it as a badge, and the top bar shows the current mode.
          </Notice>
          <p>
            For live mode on Minikube, install KEDA and apply <code>deployments/kubernetes/</code>. The API reads cluster state
            with a read-only service account in the cluster, or with <code>KUBECONFIG</code> / <code>~/.kube/config</code> outside it.
          </p>

          <h2 id="dashboard">Using the dashboard</h2>
          <ol>
            <li><strong>Overview</strong> shows whether the API, Kubernetes, RabbitMQ and the ML explainer are connected, and the latest diagnosis.</li>
            <li><strong>Workloads</strong> publishes a message spike. Expected replicas are the message count divided by the ScaledObject’s threshold, capped at 10.</li>
            <li><strong>Live Metrics</strong> polls every 2 seconds: queue depth, ready against desired replicas, and message rate. Switch to the table view or export CSV for the raw samples.</li>
            <li><strong>Root Cause</strong> runs an analysis and keeps the history in memory on the API.</li>
          </ol>
          <p>Wait 10–15 seconds after generating a workload so KEDA can react before you run an analysis.</p>

          <h2 id="reading">Reading a diagnosis</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Field</th><th>Meaning</th></tr></thead>
              <tbody>
                <tr><td>Root cause</td><td>The largest of the three measured delays that is above its threshold. <em>No scaling delay detected</em> means none was.</td></tr>
                <tr><td>Measured delays</td><td>Each delay for the slowest new pod, with its threshold drawn as a dashed line.</td></tr>
                <tr><td>Final confidence</td><td><code>rule weight × rule confidence + ML weight × ML confidence</code>, shown with its formula. It is a confidence, not an accuracy.</td></tr>
                <tr><td>Sub-cause</td><td>The ML explainer’s most likely class. Below 50% it is shown as undetermined and no targeted recommendation is made.</td></tr>
                <tr><td>Model accuracy note</td><td>The explainer’s cross-validated accuracy and its main caveat, returned by the ML service.</td></tr>
              </tbody>
            </table>
          </div>

          <h2 id="api">API reference</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Endpoint</th><th>Description</th></tr></thead>
              <tbody>
                <tr><td><code>GET /api/health</code></td><td>Status, mode, and connectivity of RabbitMQ, Kubernetes, KEDA and the ML service.</td></tr>
                <tr><td><code>GET /api/metrics</code></td><td>Queue depth, consumers, pods (total and ready), desired replicas and their source, message rate.</td></tr>
                <tr><td><code>POST /api/rca/run</code></td><td>Run an analysis. <code>400 NO_WORKLOAD</code> when the queue is empty.</td></tr>
                <tr><td><code>POST /api/rca/test</code></td><td>Analyse supplied delays (<code>cold_start_delay_ms</code>, <code>scheduling_delay_ms</code>, <code>metric_lag_ms</code>).</td></tr>
                <tr><td><code>GET /api/rca/history</code> · <code>/latest</code> · <code>/stats</code></td><td>Stored analyses. <code>latest</code> returns 404 when empty.</td></tr>
                <tr><td><code>DELETE /api/rca/clear</code></td><td>Clear stored analyses.</td></tr>
                <tr><td><code>POST /api/workload/generate</code></td><td>Publish messages: <code>{'{"count", "size", "mode"}'}</code>, mode <code>spike</code> or <code>sustained</code>.</td></tr>
                <tr><td><code>POST /api/workload/purge</code></td><td>Empty the queue.</td></tr>
                <tr><td><code>GET /healthz</code> · <code>/metrics</code></td><td>Liveness probe and Prometheus metrics.</td></tr>
              </tbody>
            </table>
          </div>

          <h2 id="config">Configuration</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Variable</th><th>Default</th><th>Purpose</th></tr></thead>
              <tbody>
                <tr><td><code>PORT</code></td><td>8080</td><td>API port</td></tr>
                <tr><td><code>ALLOWED_ORIGIN</code></td><td>—</td><td>Extra CORS origins, comma-separated (add the dashboard URL)</td></tr>
                <tr><td><code>RABBITMQ_HOST</code>, <code>_PORT</code>, <code>_USERNAME</code>, <code>_PASSWORD</code>, <code>_QUEUE</code></td><td>localhost, 5672, guest, guest, rootlens-tasks</td><td>Queue to monitor</td></tr>
                <tr><td><code>K8S_NAMESPACE</code> / <code>POD_LABEL_SELECTOR</code></td><td>default / app=consumer</td><td>Which pods are analysed</td></tr>
                <tr><td><code>KEDA_SCALED_OBJECT_NAME</code></td><td>rabbitmq-consumer-scaler</td><td>ScaledObject for threshold and replicas</td></tr>
                <tr><td><code>ML_SERVICE_URL</code> / <code>ML_ENABLED</code></td><td>http://localhost:5000 / true</td><td>ML explainer service</td></tr>
                <tr><td><code>ML_RULE_WEIGHT</code> / <code>ML_WEIGHT</code></td><td>0.6 / 0.4</td><td>Confidence weights, normalised to sum to 1</td></tr>
                <tr><td><code>REACT_APP_API_URL</code></td><td>http://localhost:8080</td><td>Dashboard only: API base URL, set at build time</td></tr>
              </tbody>
            </table>
          </div>

          <h2 id="deploy">Deploying the dashboard</h2>
          <p>
            The dashboard is a static React app. Import the repository on Vercel with <code>dashboard/</code> as the root
            directory (the repository root also works); <code>vercel.json</code> handles the build and deep links.
          </p>
          <p>
            <strong>Without a backend</strong> the deployment runs a <strong>browser demo</strong>: workloads fill a simulated
            queue in your tab, and analyses replay results recorded from the real engine and explainers. The top bar shows
            “Browser demo”.
          </p>
          <p><strong>To connect the real system</strong>, host the Go API and ML service, then:</p>
          <ol>
            <li>Set <code>REACT_APP_API_URL</code> to the public API URL in Vercel and redeploy (it is inlined at build time).</li>
            <li>Add the dashboard’s domain to the API’s <code>ALLOWED_ORIGIN</code>, or the browser will block requests.</li>
          </ol>

          <h2 id="troubleshooting">Troubleshooting</h2>
          <h3>The top bar says “API unreachable”</h3>
          <p>Check that the API is running, that <code>REACT_APP_API_URL</code> points to it, and that its <code>ALLOWED_ORIGIN</code> includes the dashboard’s origin.</p>
          <h3>Analyses return “No scaling delay detected”</h3>
          <p>No pod was created in the last five minutes, or no delay exceeded its threshold. Generate a workload, wait for KEDA to scale, then run it again.</p>
          <h3>The sub-cause is “Undetermined” or “ML unavailable”</h3>
          <p>Undetermined means no class reached 50%. ML unavailable means the API could not reach <code>ML_SERVICE_URL</code>; the root cause still comes from the rule engine.</p>

          <p style={{ marginTop: 40 }}>Ready? <Link to="/dashboard">Open the dashboard</Link>.</p>
        </article>
      </div>
    </SiteLayout>
  );
};

export default Docs;
