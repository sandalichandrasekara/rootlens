import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RCAResults from '../components/RCAResults';
import LiveMetrics from '../components/LiveMetrics';
import WorkloadGenerator from '../components/WorkloadGenerator';
import AppShell from '../components/AppShell';
import { ResearchNoticeProvider, NOTICE_KEY } from '../components/ResearchNotice';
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

const liveMetrics = {
  timestamp: '2026-12-26T12:00:00Z', queue_depth: 120, consumer_count: 1,
  pod_count: 3, ready_pod_count: 2, desired_replicas: 3, message_rate: 4.5,
  data_source: 'live', desired_replicas_source: 'keda', queue_threshold: 50,
};

const renderPage = (page) => render(<MemoryRouter>{page}</MemoryRouter>);

beforeEach(() => {
  sessionStorage.clear();
  api.getRCAHistory.mockResolvedValue({ data: [simulatedResult] });
  api.getRCAStats.mockResolvedValue({ data: { total_analyses: 1, avg_confidence: 0.7591, metric_lags: 1 } });
  api.getMetrics.mockResolvedValue({ data: liveMetrics });
  api.healthCheck.mockResolvedValue({
    data: { status: 'degraded', mode: 'demo', rabbitmq: { connected: false }, kubernetes: { connected: false }, keda: { connected: false }, ml_service: { enabled: true, available: true } },
  });
});

describe('RCAResults', () => {
  it('shows the diagnosis, measured delays, confidence formula and data source', async () => {
    renderPage(<RCAResults />);
    expect(await screen.findByRole('heading', { name: 'Diagnosis' })).toBeInTheDocument();
    expect(screen.getAllByText('Metric Propagation Lag').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Simulated data').length).toBeGreaterThan(0);
    expect(screen.getAllByText('KEDA Polling Delay').length).toBeGreaterThan(0);
    expect(screen.getByText('50.0s')).toBeInTheDocument();
    expect(screen.getByText(/Rule 75\.0% × 0\.6 \+ ML 77\.3% × 0\.4 = 75\.9%/)).toBeInTheDocument();
    expect(screen.getByText(/Experimental: treat as a hint/)).toBeInTheDocument();
    expect(screen.getByText('mean final confidence (not accuracy)')).toBeInTheDocument();
    expect(screen.getByText('Targeted recommendations')).toBeInTheDocument();
  });

  it('does not present an undetermined sub-cause as identified', async () => {
    api.getRCAHistory.mockResolvedValue({
      data: [{ ...simulatedResult, sub_cause: 'undetermined', method_agreement: 'explainer_fallback' }],
    });
    renderPage(<RCAResults />);
    expect(await screen.findByText('Sub-cause undetermined')).toBeInTheDocument();
    expect(screen.getByText('No sub-cause reached 50% confidence')).toBeInTheDocument();
    expect(screen.queryByText('Targeted recommendations')).not.toBeInTheDocument();
  });

  it('reports a failed history load', async () => {
    api.getRCAHistory.mockRejectedValue({ message: 'Network Error' });
    renderPage(<RCAResults />);
    expect(await screen.findByText(/Could not load analysis history: Network Error/)).toBeInTheDocument();
  });

  it('shows the API error message when an analysis is rejected', async () => {
    api.runRCA.mockRejectedValue({ status: 400, message: 'Queue is empty: generate a workload first' });
    renderPage(<RCAResults />);
    fireEvent.click(await screen.findByRole('button', { name: /Run analysis/ }));
    expect(await screen.findByText('Queue is empty: generate a workload first')).toBeInTheDocument();
  });

  it('asks for confirmation before clearing history', async () => {
    api.clearRCAHistory.mockResolvedValue({ data: {} });
    renderPage(<RCAResults />);
    fireEvent.click(await screen.findByRole('button', { name: /Clear history/ }));
    const dialog = await screen.findByRole('dialog');
    expect(api.clearRCAHistory).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(api.clearRCAHistory).toHaveBeenCalledTimes(1));
  });
});

describe('LiveMetrics', () => {
  it('shows ready vs total pods and where desired replicas come from', async () => {
    renderPage(<LiveMetrics />);
    expect(await screen.findByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByText('from KEDA')).toBeInTheDocument();
  });

  it('offers a table view of the samples', async () => {
    renderPage(<LiveMetrics />);
    fireEvent.click(await screen.findByRole('button', { name: 'Table' }));
    expect(screen.getByRole('columnheader', { name: 'Queue depth' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '120' })).toBeInTheDocument();
  });
});

describe('WorkloadGenerator', () => {
  it('publishes the configured spike', async () => {
    api.generateWorkload.mockResolvedValue({ data: { message: 'Published 100 messages' } });
    renderPage(<WorkloadGenerator />);
    fireEvent.click(screen.getByRole('button', { name: 'Small · 100' }));
    fireEvent.click(screen.getByRole('button', { name: /Generate workload/ }));
    await waitFor(() => expect(api.generateWorkload).toHaveBeenCalledWith({ count: 100, size: 1024, mode: 'spike' }));
    expect(await screen.findByText('Published 100 messages')).toBeInTheDocument();
  });

  it('only purges after confirmation', async () => {
    api.purgeQueue.mockResolvedValue({ data: { message: 'Queue purged' } });
    renderPage(<WorkloadGenerator />);
    fireEvent.click(screen.getByRole('button', { name: /Purge queue/ }));
    expect(api.purgeQueue).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Purge queue' }));
    await waitFor(() => expect(api.purgeQueue).toHaveBeenCalledTimes(1));
  });
});

describe('Research notice', () => {
  const app = () => render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <ResearchNoticeProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<p>overview</p>} />
          </Route>
        </Routes>
      </ResearchNoticeProvider>
    </MemoryRouter>
  );

  it('appears on first visit and stays dismissed for the session', async () => {
    const { unmount } = app();
    const dialog = screen.getByRole('dialog', { name: 'Built for research, not production' });
    expect(within(dialog).getByText(/not been tested with production workloads/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'I understand' }));
    expect(sessionStorage.getItem(NOTICE_KEY)).toBe('1');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    unmount();

    app();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('can be reopened from the research chip', async () => {
    sessionStorage.setItem(NOTICE_KEY, '1');
    app();
    fireEvent.click(screen.getByRole('button', { name: /Research prototype/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows the API mode in the top bar', async () => {
    sessionStorage.setItem(NOTICE_KEY, '1');
    app();
    expect(await screen.findByText('Demo mode')).toBeInTheDocument();
  });
});
