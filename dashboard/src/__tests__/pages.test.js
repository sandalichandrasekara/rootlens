import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RCAResults from '../components/RCAResults';
import LiveMetrics from '../components/LiveMetrics';
import * as api from '../services/api';

jest.mock('../services/api');

// Shape returned by POST /api/rca/run (pkg/types/rca_types.go)
const simulatedResult = {
  root_cause: 'METRIC_PROPAGATION_LAG',
  rule_based_confidence: 0.75,
  ml_confidence: 0.7726,
  sub_cause: 'keda_polling_delay',
  sub_cause_confidence: 0.7726,
  sub_cause_probabilities: { keda_polling_delay: 0.7726, hpa_sync_delay: 0.2274 },
  sub_cause_explanation: {
    top_features: [{ feature: 'queue_depth_at_lag', value: 500, importance: 0.36 }],
    summary: 'Most influential feature: queue_depth_at_lag = 500.00',
  },
  sub_cause_recommendations: ['Reduce pollingInterval in ScaledObject'],
  sub_cause_model_quality: { loocv_accuracy: 1, n_samples: 40, note: 'Experimental: treat as a hint.' },
  final_confidence: 0.7591,
  method_agreement: 'explainer_success',
  rule_weight: 0.6,
  ml_weight: 0.4,
  delays: {
    cold_start_seconds: 8, scheduling_seconds: 5, metric_lag_seconds: 50,
    cold_start_threshold_seconds: 2, scheduling_threshold_seconds: 1, metric_lag_threshold_seconds: 5,
  },
  data_source: 'simulated',
  detected_at: '2026-12-26T12:00:00Z',
  evidence: ['Metric propagation is dominant delay: 50.00s'],
  recommendations: ['Reduce KEDA polling interval'],
};

const renderPage = (page) => render(<MemoryRouter>{page}</MemoryRouter>);

describe('RCAResults', () => {
  beforeEach(() => {
    api.getRCAHistory.mockResolvedValue({ data: [simulatedResult] });
    api.getRCAStats.mockResolvedValue({ data: { total_analyses: 1, avg_confidence: 0.7591 } });
  });

  it('shows the diagnosis, measured delays and its data source', async () => {
    renderPage(<RCAResults />);
    expect(await screen.findByText('Simulated data')).toBeInTheDocument();
    expect(screen.getAllByText('KEDA Polling Delay').length).toBeGreaterThan(0); // card and history table
    expect(screen.getByText('50.0s')).toBeInTheDocument();
    expect(screen.getByText(/Rule 75\.0% × 0\.6 \+ ML 77\.3% × 0\.4 = 75\.9%/)).toBeInTheDocument();
    expect(screen.getByText(/Experimental: treat as a hint/)).toBeInTheDocument();
    expect(screen.getByText('mean final confidence (not accuracy)')).toBeInTheDocument();
  });

  it('does not present an undetermined sub-cause as identified', async () => {
    api.getRCAHistory.mockResolvedValue({
      data: [{ ...simulatedResult, sub_cause: 'undetermined', method_agreement: 'explainer_fallback' }],
    });
    renderPage(<RCAResults />);
    expect(await screen.findByText('Sub-Cause Undetermined')).toBeInTheDocument();
    expect(screen.queryByText('Targeted Recommendations')).not.toBeInTheDocument();
  });

  it('reports a failed history load', async () => {
    api.getRCAHistory.mockRejectedValue({ message: 'Network Error' });
    renderPage(<RCAResults />);
    expect(await screen.findByText(/Could not load analysis history: Network Error/)).toBeInTheDocument();
  });
});

describe('LiveMetrics', () => {
  it('shows ready vs total pods and where desired replicas come from', async () => {
    api.getMetrics.mockResolvedValue({
      data: {
        timestamp: '2026-12-26T12:00:00Z', queue_depth: 120, consumer_count: 1,
        pod_count: 3, ready_pod_count: 2, desired_replicas: 3, message_rate: 4.5,
        data_source: 'live', desired_replicas_source: 'keda', queue_threshold: 50,
      },
    });
    renderPage(<LiveMetrics />);
    await waitFor(() => expect(screen.getByText('2 / 3')).toBeInTheDocument());
    expect(screen.getByText('from KEDA')).toBeInTheDocument();
  });
});
