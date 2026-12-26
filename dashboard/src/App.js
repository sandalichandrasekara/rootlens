import React from 'react';
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary';
import { ResearchNoticeProvider } from './components/ResearchNotice';
import AppShell from './components/AppShell';
import Home from './components/Home';
import Research from './components/Research';
import Docs from './components/Docs';
import NotFound from './components/NotFound';
import Dashboard from './components/Dashboard';
import LiveMetrics from './components/LiveMetrics';
import RCAResults from './components/RCAResults';
import WorkloadGenerator from './components/WorkloadGenerator';

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <ResearchNoticeProvider>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/research" element={<Research />} />
            <Route path="/docs" element={<Docs />} />

            {/* The shell stays mounted while moving between app pages. */}
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/workload" element={<WorkloadGenerator />} />
              <Route path="/metrics" element={<LiveMetrics />} />
              <Route path="/analysis" element={<RCAResults />} />
            </Route>

            {/* Retired pages */}
            <Route path="/about" element={<Navigate to="/research" replace />} />
            <Route path="/features" element={<Navigate to="/" replace />} />
            <Route path="/pricing" element={<Navigate to="/" replace />} />
            <Route path="/contact" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </ResearchNoticeProvider>
      </Router>
    </ErrorBoundary>
  );
}

export default App;
