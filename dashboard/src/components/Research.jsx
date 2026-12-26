import React from 'react';
import { Link } from 'react-router-dom';
import SiteLayout from './site/SiteLayout';
import { Notice } from './ui';
import { REPO_URL, AUDIT_URL } from '../lib/rca';

const Research = () => (
  <SiteLayout title="Research">
    <section className="page-head">
      <div className="site-container">
        <span className="eyebrow">Research</span>
        <h1>Diagnosing KEDA autoscaling delays</h1>
        <p>
          RootLens is a final-year research project. This page summarises the question, the method, what the results
          show, and where they stop.
        </p>
      </div>
    </section>

    <section className="site-container" style={{ maxWidth: 820, padding: '56px 24px 96px' }}>
      <div className="prose">
        <Notice tone="warn" title="Research prototype">
          RootLens has not been tested with production workloads. The models were trained on fault-injection runs from
          a single-node Minikube cluster.
        </Notice>

        <h2>The question</h2>
        <p>
          Event-driven autoscaling with KEDA adds pods when a queue backs up, but a scale-out is never instant. When it is
          slow, engineers correlate RabbitMQ metrics, KEDA logs and pod events by hand to find out why. The project asks
          whether that diagnosis can be automated: <strong>given one scale-out, can a system name the delay that
          dominated, and the most likely reason for it, with a confidence that means something?</strong>
        </p>

        <h2>Method</h2>
        <h3>Measuring the delay</h3>
        <p>For every pod created during a scale-out, RootLens measures three intervals:</p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Delay</th><th>Interval</th><th>Threshold</th></tr></thead>
            <tbody>
              <tr><td>Pod cold start</td><td><code>Ready − Scheduled</code></td><td>2 s</td></tr>
              <tr><td>Scheduling contention</td><td><code>Scheduled − Created</code></td><td>1 s</td></tr>
              <tr><td>Metric propagation lag</td><td><code>First pod created − Queue breach</code></td><td>5 s</td></tr>
            </tbody>
          </table>
        </div>
        <p>
          The queue breach is the moment queue depth first crossed the KEDA threshold, recorded by a background poller.
          Only pods from the last five minutes, or still starting, are analysed; a pod that is not ready yet is measured up
          to now. The slowest pod is used, and the largest delay above its threshold is the root cause.
        </p>

        <h3>Explaining the sub-cause</h3>
        <p>
          Each root-cause category has its own RandomForest classifier, trained on labelled fault-injection runs (for example
          large images, failing readiness probes, tainted nodes, long KEDA polling intervals). Its features come from the pod
          spec, pod status, Kubernetes events and the ScaledObject, built by the same code at training and inference time.
        </p>

        <h3>Combining the two</h3>
        <p>
          The final confidence is <code>0.6 × rule confidence + 0.4 × ML confidence</code>. Below 50% ML confidence the
          sub-cause is reported as undetermined and no targeted recommendation is made. If the ML service is unavailable,
          the rule-based result is returned on its own.
        </p>

        <h2>Results</h2>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Explainer</th><th>Runs</th><th>LOOCV accuracy (95% CI)</th><th>Majority baseline</th></tr></thead>
            <tbody>
              <tr><td>Cold start</td><td>47</td><td><strong>89.4%</strong> (77.4–95.4%)</td><td>21%</td></tr>
              <tr><td>Scheduling</td><td>50</td><td>100% (92.9–100%)</td><td>20%</td></tr>
              <tr><td>Metric propagation</td><td>40</td><td>100% (91.2–100%)</td><td>25%</td></tr>
            </tbody>
          </table>
        </div>
        <p>
          Only the cold-start figure is evidence of generalisation. In the scheduling data each class used one fixed pod
          spec, so four if-statements also score 100%. In the metric-propagation data, three of the four sub-causes were not
          actually induced; their labels name the scenario script that ran, not an observed fault.
        </p>
        <p>
          On calibration, the ML probability alone was better calibrated than the 60/40 hybrid (Brier score 0.030 against
          0.044), so the hybrid weighting is kept for interpretability rather than accuracy.
        </p>

        <h2>Limitations</h2>
        <ul>
          <li>One single-node Minikube cluster; no multi-node scheduling, real registries under load, or production traffic.</li>
          <li>Small datasets (40–50 runs per category), so confidence intervals are wide.</li>
          <li>Each class was produced by one scenario script, so some features are confounded with the label.</li>
          <li>Feature importance is the model’s global ranking, not a per-prediction explanation.</li>
          <li>Analysis history is held in memory and lost when the API restarts.</li>
        </ul>

        <h2>What would make the numbers trustworthy</h2>
        <ol>
          <li>Collect training data through the same collectors the API uses, so features are measured rather than assigned.</li>
          <li>Verify that each injected fault actually occurred before labelling the run.</li>
          <li>Vary images, resource requests and queue depths within every class.</li>
          <li>Induce each metric-propagation sub-cause for real, or merge the classes that cannot be separated.</li>
          <li>Hold out whole scenarios, not individual runs, when testing.</li>
        </ol>

        <h2>Sources</h2>
        <p>
          The full audit, including every figure above and how to reproduce it, is in{' '}
          <a href={AUDIT_URL} target="_blank" rel="noopener noreferrer">docs/ACCURACY_AUDIT.md</a>. Code, data and
          training scripts are on <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>.
          See the <Link to="/docs">documentation</Link> to run it yourself.
        </p>
      </div>
    </section>
  </SiteLayout>
);

export default Research;
