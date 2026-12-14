import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';

interface ErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Unexpected interface runtime exception.',
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[86:ErrorBoundary]', error, info.componentStack);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0c0b] p-6">
          <div className="w-full max-w-md">
            <TacticalPanel title="CRITICAL RUNTIME FAULT" badge="ERROR">
              <p className="mb-4 font-mono text-xs text-[#e6b3ab]">{this.state.message}</p>
              <TacticalButton
                variant="danger"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  this.props.onReset?.();
                }}
              >
                Reinitialize Interface
              </TacticalButton>
            </TacticalPanel>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
