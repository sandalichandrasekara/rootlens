import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import Logo from '../ui/Logo';
import { IconGithub, IconMenu, IconX, IconArrowRight } from '../ui/icons';
import { ResearchChip } from '../ResearchNotice';
import { REPO_URL } from '../../lib/rca';
import '../../styles/site.css';

const LINKS = [
  { to: '/research', label: 'Research' },
  { to: '/docs', label: 'Docs' },
];

const SiteLayout = ({ children, title, darkHero = false }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const location = useLocation();

  useEffect(() => {
    document.title = title ? `${title} · RootLens` : 'RootLens · Root cause analysis for KEDA autoscaling';
  }, [title]);

  useEffect(() => { setMenuOpen(false); window.scrollTo({ top: 0 }); }, [location.pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="site">
      <header className={`site-nav ${scrolled ? 'is-scrolled' : ''} ${menuOpen ? 'is-open' : ''} ${darkHero && !scrolled && !menuOpen ? 'on-dark' : ''}`}>
        <div className="site-container site-nav-inner">
          <Link to="/" className="site-brand"><Logo size={28} light={darkHero && !scrolled && !menuOpen} /><span>RootLens</span></Link>
          <nav className="site-links" aria-label="Site">
            {LINKS.map((l) => <NavLink key={l.to} to={l.to}>{l.label}</NavLink>)}
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer"><IconGithub />GitHub</a>
          </nav>
          <div className="site-nav-cta">
            <ResearchChip dark={darkHero && !scrolled && !menuOpen} />
            <Link to="/dashboard" className="btn btn-primary btn-sm">Open dashboard</Link>
          </div>
          <button type="button" className="site-menu-btn" onClick={() => setMenuOpen((o) => !o)}
            aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen}>
            {menuOpen ? <IconX /> : <IconMenu />}
          </button>
        </div>
        {menuOpen && (
          <nav className="site-mobile-menu" aria-label="Site">
            {LINKS.map((l) => <NavLink key={l.to} to={l.to}>{l.label}<IconArrowRight /></NavLink>)}
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub<IconArrowRight /></a>
            <Link to="/dashboard" className="btn btn-primary btn-block">Open dashboard</Link>
          </nav>
        )}
      </header>

      <main>{children}</main>

      <footer className="site-footer">
        <div className="site-container site-footer-inner">
          <div className="site-footer-brand">
            <Link to="/" className="site-brand"><Logo size={24} /><span>RootLens</span></Link>
            <p>Root cause analysis for KEDA autoscaling delays. A final-year research project, not tested with production workloads.</p>
          </div>
          <div className="site-footer-cols">
            <div>
              <span>Product</span>
              <Link to="/dashboard">Dashboard</Link>
              <Link to="/analysis">Root cause analysis</Link>
              <Link to="/metrics">Live metrics</Link>
            </div>
            <div>
              <span>Project</span>
              <Link to="/research">Research</Link>
              <Link to="/docs">Documentation</Link>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer">Source code</a>
            </div>
          </div>
        </div>
        <div className="site-container site-footer-bottom">
          <span>© {new Date().getFullYear()} RootLens · MIT License</span>
        </div>
      </footer>
    </div>
  );
};

export default SiteLayout;
