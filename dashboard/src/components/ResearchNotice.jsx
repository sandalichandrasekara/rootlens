import React, { createContext, useCallback, useContext, useState } from 'react';
import { Sheet } from './ui';
import { IconFlask, IconCheck } from './ui/icons';
import { AUDIT_URL } from '../lib/rca';

export const NOTICE_KEY = 'rootlens-research-notice-ack';

const readAck = () => {
  try { return sessionStorage.getItem(NOTICE_KEY) === '1'; } catch { return false; }
};

const NoticeContext = createContext({ open: () => {} });
export const useResearchNotice = () => useContext(NoticeContext);

/**
 * Research-prototype notice. Shown when the site is opened (once per browser
 * session) and on demand from the "Research prototype" chip.
 */
export const ResearchNoticeProvider = ({ children }) => {
  const [visible, setVisible] = useState(() => !readAck());

  const acknowledge = useCallback(() => {
    try { sessionStorage.setItem(NOTICE_KEY, '1'); } catch { /* storage disabled: show again next load */ }
    setVisible(false);
  }, []);

  return (
    <NoticeContext.Provider value={{ open: () => setVisible(true) }}>
      {children}
      <Sheet open={visible} onClose={acknowledge} labelledBy="research-notice-title">
        <div className="research-notice">
          <div className="research-notice-icon"><IconFlask /></div>
          <span className="research-notice-eyebrow">Research prototype</span>
          <h2 id="research-notice-title">Built for research, not production</h2>
          <p className="research-notice-lead">
            RootLens was developed as a final-year research project on diagnosing KEDA autoscaling delays.
            It has not been tested with production workloads.
          </p>
          <ul className="research-notice-list">
            <li><IconCheck /><span>Models were trained on fault-injection runs from a single-node Minikube cluster.</span></li>
            <li><IconCheck /><span>Without a connected cluster, the dashboard runs in demo mode and every result is labelled <strong>simulated</strong>.</span></li>
            <li><IconCheck /><span>Treat diagnoses as decision support, not as ground truth for production changes.</span></li>
          </ul>
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={acknowledge} autoFocus>
            I understand
          </button>
          <a className="research-notice-link" href={AUDIT_URL} target="_blank" rel="noopener noreferrer">
            Read the accuracy audit
          </a>
        </div>
      </Sheet>
    </NoticeContext.Provider>
  );
};

export const ResearchChip = ({ dark = false }) => {
  const { open } = useResearchNotice();
  return (
    <button type="button" className={`research-chip ${dark ? 'research-chip-dark' : ''}`} onClick={open}>
      <IconFlask />
      <span>Research prototype</span>
    </button>
  );
};
