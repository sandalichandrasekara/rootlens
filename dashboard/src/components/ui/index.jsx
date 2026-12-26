import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconAlert, IconCheck, IconInfo } from './icons';

export const Widget = ({ title, subtitle, action, children, className = '', flush = false, ...rest }) => (
  <section className={`card widget ${className}`} {...rest}>
    {(title || action) && (
      <header className="widget-header">
        <div>
          {title && <h2 className="widget-title">{title}</h2>}
          {subtitle && <p className="widget-subtitle">{subtitle}</p>}
        </div>
        {action}
      </header>
    )}
    <div className={`widget-body ${flush ? 'flush' : ''}`}>{children}</div>
  </section>
);

const toneIcon = { ok: IconCheck, warn: IconAlert, bad: IconAlert, info: IconInfo };

// Status is never colour alone: every badge carries an icon or a dot plus a label.
export const Badge = ({ tone, icon = true, size, children }) => {
  const ToneIcon = toneIcon[tone];
  return (
    <span className={`badge ${tone ? `badge-${tone}` : ''} ${size === 'lg' ? 'badge-lg' : ''}`}>
      {icon && ToneIcon && <ToneIcon />}
      {children}
    </span>
  );
};

export const Notice = ({ tone = 'info', title, children, action }) => {
  const ToneIcon = tone === 'info' ? IconInfo : IconAlert;
  return (
    <div className={`notice ${tone !== 'info' ? `notice-${tone}` : ''}`} role={tone === 'bad' ? 'alert' : 'status'}>
      <ToneIcon />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
      {action && <div className="notice-action">{action}</div>}
    </div>
  );
};

export const Segmented = ({ options, value, onChange, label }) => (
  <div className="segmented" role="group" aria-label={label}>
    {options.map((o) => (
      <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
        {o.label}
      </button>
    ))}
  </div>
);

export const Meter = ({ value, muted = false, label }) => (
  <div className={`meter ${muted ? 'meter-muted' : ''}`} role="meter" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={Math.round((value || 0) * 100)} aria-label={label}>
    <span style={{ width: `${Math.max(0, Math.min(1, value || 0)) * 100}%` }} />
  </div>
);

export const EmptyState = ({ icon, title, children, action }) => (
  <div className="empty">
    {icon && <div className="empty-icon">{icon}</div>}
    <h3>{title}</h3>
    {children && <p>{children}</p>}
    {action}
  </div>
);

export const Spinner = () => <span className="spinner" aria-hidden="true" />;

/**
 * iOS-style sheet. Centered on desktop, slides up from the bottom on phones.
 * Closes on Escape and backdrop click (unless `dismissible` is false), and
 * plays an exit animation before unmounting.
 */
export const Sheet = ({ open, onClose, dismissible = true, labelledBy, children }) => {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const panel = useRef(null);

  useEffect(() => {
    if (open) { setMounted(true); setClosing(false); return undefined; }
    if (!mounted) return undefined;
    setClosing(true);
    const t = setTimeout(() => { setMounted(false); setClosing(false); }, 220);
    return () => clearTimeout(t);
  }, [open, mounted]);

  const requestClose = useCallback(() => { if (dismissible) onClose?.(); }, [dismissible, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; };
  }, [open, requestClose]);

  if (!mounted) return null;
  return createPortal(
    <div className={`sheet-backdrop ${closing ? 'sheet-closing' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1} ref={panel}>
        {children}
      </div>
    </div>,
    document.body
  );
};
