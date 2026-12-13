"use client";

import { Component, type ReactNode } from "react";
import { Button } from "./primitives";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onReset?: () => void;
  resetKey?: number;
}

interface State {
  error: Error | null;
}

/**
 * Last-resort guard for the canvas surface: a rendering failure in the
 * token overlay (or the flow itself) must never blank the workspace.
 * The workspace document lives in the Zustand store, so remounting the
 * canvas from the fallback is always safe.
 */
export class CanvasErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("[buildsys] canvas surface error contained:", error);
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div className="canvas-error-fallback" role="alert">
        <h2>The canvas hit a rendering error</h2>
        <p>Your design is saved in this browser. Reloading the canvas recovers the view without touching the workspace.</p>
        <Button
          variant="primary"
          onClick={() => {
            this.setState({ error: null });
            this.props.onReset?.();
          }}
        >
          Reload canvas
        </Button>
      </div>
    );
  }
}
