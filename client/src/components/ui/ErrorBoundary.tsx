import { Component, type ReactNode } from 'react';

/** Last line of defence: a render error shows a way back instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[ui] render error', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="main-content" id="main">
        <div className="not-found">
          <span className="card-kicker">Something went wrong</span>
          <h1>This page hit an error.</h1>
          <p>The live match is still running. Reload to pick it up again.</p>
          <div className="home-cta">
            <button type="button" className="btn btn-lg" onClick={() => window.location.reload()}>
              Reload
            </button>
            <a className="text-link" href="#/">
              Go to home
            </a>
          </div>
        </div>
      </main>
    );
  }
}
