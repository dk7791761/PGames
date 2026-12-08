// A crash in one component should not leave a black screen in a room full of
// people. React unmounts the whole tree on an unhandled render error, so both
// apps are wrapped in this.

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Sidekick crashed:', error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="crash">
        <span className="eyebrow">Something broke</span>
        <h1>That screen failed to render</h1>
        <p>{error.message}</p>
        <button className="btn btn-primary btn-lg" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
