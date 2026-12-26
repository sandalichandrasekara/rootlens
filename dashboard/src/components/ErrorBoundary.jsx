import React from 'react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({
      error: error,
      errorInfo: errorInfo
    });

    if (process.env.NODE_ENV === 'development') {
      console.error('ErrorBoundary caught an error:', error, errorInfo);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20, background: 'var(--canvas)' }}>
        <div className="card" style={{ maxWidth: 480, width: '100%', padding: 32, textAlign: 'center' }}>
          <h2 style={{ fontSize: 20, marginBottom: 8 }}>Something went wrong</h2>
          <p style={{ color: 'var(--text-2)', marginBottom: 24 }}>An unexpected error occurred. Try again, or refresh the page.</p>
          {process.env.NODE_ENV === 'development' && this.state.error && (
            <details style={{ textAlign: 'left', marginBottom: 24 }}>
              <summary style={{ cursor: 'pointer', color: 'var(--blue-600)', marginBottom: 8 }}>Error details</summary>
              <pre className="formula" style={{ whiteSpace: 'pre-wrap', maxHeight: 200, overflow: 'auto', color: 'var(--bad)' }}>
                {this.state.error.toString()}
                {this.state.errorInfo?.componentStack}
              </pre>
            </details>
          )}
          <div className="actions-row" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={this.handleRetry}>Try again</button>
            <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>Refresh page</button>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
