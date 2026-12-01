import React from 'react';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { AppLogger } from '../lib/logger';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack?: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected UI error occurred.',
      errorStack: error.stack,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    AppLogger.error(
      'ErrorBoundary',
      error.message || 'React render exception',
      `${error.stack || ''}\n${info.componentStack || ''}`
    );
  }

  private handleDownloadLogs = () => {
    const json = AppLogger.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aurixa-crash-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-red-50 border border-red-200 flex items-center justify-center shrink-0 text-red-600">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold text-slate-900">
                AURIXA Workspace Recovery Mode
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                An unhandled error was intercepted and logged so your campus session did not crash silently.
              </p>
            </div>
          </div>

          <div className="bg-slate-950 text-slate-100 rounded-lg p-4 overflow-x-auto">
            <div className="text-xs font-mono text-red-300 break-words">
              {this.state.errorMessage}
            </div>
            {this.state.errorStack && (
              <pre className="mt-2 text-[11px] font-mono text-slate-400 whitespace-pre-wrap max-h-48 overflow-y-auto">
                {this.state.errorStack}
              </pre>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1F3D2B] text-white text-sm font-semibold hover:bg-[#172e20] transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Application
            </button>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '', errorStack: undefined })}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition cursor-pointer"
            >
              Try Recovering View
            </button>
            <button
              type="button"
              onClick={this.handleDownloadLogs}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition cursor-pointer ml-auto"
            >
              <Download className="w-4 h-4" />
              Export Error Report
            </button>
          </div>
        </div>
      </div>
    );
  }
}
