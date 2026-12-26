import * as demo from '../services/demoApi';
import scenarios from '../services/demoScenarios.json';

beforeEach(() => demo.resetDemoState());

describe('browser demo API', () => {
  it('reports itself as a standalone demo, not a live system', async () => {
    const { data } = await demo.healthCheck();
    expect(data).toMatchObject({ mode: 'demo', standalone: true, kubernetes: { connected: false } });
    expect(data.ml_service.available).toBe(false);
  });

  it('rejects an analysis with an empty queue, like the API', async () => {
    await expect(demo.runRCA()).rejects.toMatchObject({ status: 400, data: { error: 'NO_WORKLOAD' } });
  });

  it('fills the queue and estimates replicas as ceil(depth / 50), capped at 10', async () => {
    await demo.generateWorkload({ count: 120, size: 512 });
    let { data } = await demo.getMetrics();
    expect(data).toMatchObject({ queue_depth: 120, desired_replicas: 3, data_source: 'simulated', desired_replicas_source: 'estimate' });

    await demo.generateWorkload({ count: 5000, size: 512 });
    ({ data } = await demo.getMetrics());
    expect(data.desired_replicas).toBe(10);

    await demo.purgeQueue();
    ({ data } = await demo.getMetrics());
    expect(data).toMatchObject({ queue_depth: 0, desired_replicas: 0 });
  });

  it('validates workload requests', async () => {
    await expect(demo.generateWorkload({ count: 0, size: 512 })).rejects.toMatchObject({ status: 400 });
  });

  it('replays the recorded scenarios in order, all labelled simulated', async () => {
    await demo.generateWorkload({ count: 500, size: 1024 });
    const causes = [];
    for (let i = 0; i < 4; i += 1) {
      const { data } = await demo.runRCA(); // eslint-disable-line no-await-in-loop
      expect(data.data_source).toBe('simulated');
      expect(Date.parse(data.detected_at)).not.toBeNaN();
      causes.push(data.root_cause);
    }
    expect(causes).toEqual([...scenarios.map((s) => s.root_cause), scenarios[0].root_cause]);

    const { data: stats } = await demo.getRCAStats();
    expect(stats).toMatchObject({ total_analyses: 4, cold_starts: 2, scheduling_delays: 1, metric_lags: 1, unknown: 0 });

    await demo.clearRCAHistory();
    expect((await demo.getRCAHistory()).data).toEqual([]);
    await expect(demo.getLatestRCA()).rejects.toMatchObject({ status: 404 });
  });

  it('recorded scenarios are internally consistent', () => {
    scenarios.forEach((s) => {
      const expected = s.rule_based_confidence * s.rule_weight + s.ml_confidence * s.ml_weight;
      expect(s.final_confidence).toBeCloseTo(expected, 3);
      const probs = Object.values(s.sub_cause_probabilities);
      expect(probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
      expect(Math.max(...probs)).toBeCloseTo(s.sub_cause_confidence, 4);
    });
  });
});
