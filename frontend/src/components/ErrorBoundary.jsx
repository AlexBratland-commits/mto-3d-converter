import { Component } from "react";

/* [FASE 6-FIKS] 6p: En feil i én del skal ikke gi tom skjerm. */
export default class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err) { console.error("Visningen feilet:", err); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="notice" role="alert">
        <p>{this.props.message}</p>
        <button type="button" className="btn" onClick={() => window.location.reload()}>Last siden på nytt</button>
      </div>
    );
  }
}
