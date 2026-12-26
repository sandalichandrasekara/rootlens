import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { HealthProvider, useHealth } from '../context/HealthContext';
import { ResearchChip } from './ResearchNotice';
import {
  IconOverview, IconActivity, IconSearch, IconBolt, IconBook, IconSidebar, IconGithub,
} from './ui/icons';
import { REPO_URL } from '../lib/rca';
import Logo from './ui/Logo';
import '../styles/shell.css';

export const APP_NAV = [
  { to: '/dashboard', label: 'Overview', icon: IconOverview, title: 'Overview', subtitle: 'System health and the latest diagnosis' },
  { to: '/workload', label: 'Workloads', icon: IconBolt, title: 'Workloads', subtitle: 'Publish a message spike to trigger KEDA scaling' },
  { to: '/metrics', label: 'Live Metrics', icon: IconActivity, title: 'Live Metrics', subtitle: 'Queue depth, replicas and throughput' },
  { to: '/analysis', label: 'Root Cause', icon: IconSearch, title: 'Root Cause Analysis', subtitle: 'Diagnose why scaling was slow' },
];

const COLLAPSE_KEY = 'rootlens-sidebar-collapsed';

const ModePill = () => {
  const { health, reachable, loading } = useHealth();
  if (loading && !health) return <span className="mode-pill"><span className="dot dot-pending" />Connecting</span>;
  if (!reachable) return <span className="mode-pill mode-pill-bad"><span className="dot dot-bad" />API unreachable</span>;
  if (health.mode === 'live') return <span className="mode-pill mode-pill-ok"><span className="dot dot-live" />Live cluster</span>;
  if (health.standalone) {
    return <span className="mode-pill mode-pill-warn" title="No backend deployed: recorded results replayed in your browser"><span className="dot dot-warn" />Browser demo</span>;
  }
  return <span className="mode-pill mode-pill-warn" title="No cluster connected: results are simulated"><span className="dot dot-warn" />Demo mode</span>;
};

const Sidebar = ({ collapsed, onToggle }) => (
  <aside className={`sidebar ${collapsed ? 'is-collapsed' : ''}`} aria-label="Main navigation">
    <div className="sidebar-brand">
      <Link to="/" className="brand" title="RootLens home">
        <Logo size={28} light className="brand-mark" />
        <span className="brand-name">RootLens</span>
      </Link>
    </div>
    <nav className="sidebar-nav">
      {APP_NAV.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} className="sidebar-link" title={collapsed ? label : undefined}>
          <Icon />
          <span className="sidebar-label">{label}</span>
        </NavLink>
      ))}
    </nav>
    <div className="sidebar-footer">
      <Link to="/docs" className="sidebar-link" title={collapsed ? 'Docs' : undefined}>
        <IconBook /><span className="sidebar-label">Docs</span>
      </Link>
      <a href={REPO_URL} className="sidebar-link" target="_blank" rel="noopener noreferrer" title={collapsed ? 'GitHub' : undefined}>
        <IconGithub /><span className="sidebar-label">GitHub</span>
      </a>
      <button type="button" className="sidebar-link sidebar-toggle" onClick={onToggle}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        <IconSidebar /><span className="sidebar-label">Collapse</span>
      </button>
    </div>
  </aside>
);

const TabBar = () => (
  <nav className="tabbar" aria-label="Main navigation">
    {APP_NAV.map(({ to, label, icon: Icon }) => (
      <NavLink key={to} to={to} className="tabbar-link">
        <Icon />
        <span>{label}</span>
      </NavLink>
    ))}
  </nav>
);

const AppShell = () => {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
  });
  const page = APP_NAV.find((n) => n.to === location.pathname) || APP_NAV[0];

  useEffect(() => {
    try { localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ }
  }, [collapsed]);

  useEffect(() => {
    document.title = `${page.title} · RootLens`;
    window.scrollTo({ top: 0 });
  }, [page.title]);

  return (
    <HealthProvider>
      <div className={`app ${collapsed ? 'sidebar-collapsed' : ''}`}>
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} />
        <div className="app-main">
          <header className="topbar">
            <Link to="/" className="topbar-brand" aria-label="RootLens home"><Logo size={28} /></Link>
            <div className="topbar-titles">
              <h1 className="topbar-title">{page.title}</h1>
              <p className="topbar-subtitle">{page.subtitle}</p>
            </div>
            <div className="topbar-actions">
              <ResearchChip />
              <ModePill />
            </div>
          </header>
          <main className="app-content" key={location.pathname}>
            <Outlet />
          </main>
        </div>
        <TabBar />
      </div>
    </HealthProvider>
  );
};

export default AppShell;
