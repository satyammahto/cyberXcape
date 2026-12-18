import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected terminal exception occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('CYBERXCAPE ErrorBoundary:', error, info);
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#050806] text-[#F1F5F2] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#09110D] border border-red-500/40 rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-400">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h1 className="font-display text-2xl font-bold uppercase tracking-wider">
                Vault Interface Recovery
              </h1>
            </div>
            <p className="text-sm text-[#9FB0A6] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 bg-[#22C55E] hover:bg-[#16A34A] text-[#050806] font-semibold text-sm rounded transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Terminal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
