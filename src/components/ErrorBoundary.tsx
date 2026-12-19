import React from "react";

interface ErrorBoundaryProps {
  readonly children: React.ReactNode;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : "An unexpected display error occurred.";
    return { hasError: true, message };
  }

  override componentDidCatch(error: unknown): void {
    console.error("KYORP runtime error caught by ErrorBoundary:", error);
  }

  private handleReload = () => {
    window.location.hash = "#home";
    window.location.reload();
  };

  override render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F6F1E7] px-6 py-16 text-[#12100E]">
          <div className="w-full max-w-lg border border-[#12100E]/15 bg-[#FBF8F2] p-8 text-center">
            <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-[#8A6220]">
              KYORP — Key to Original Purity
            </p>
            <h1 className="mt-3 font-serif-display text-3xl font-medium text-[#12100E]">
              Unable to load this view
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#575046]">
              {this.state.message || "Please reload the page to return to the storefront."}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-6 inline-flex items-center justify-center bg-[#1B2A22] px-6 py-3 text-xs font-medium uppercase tracking-[0.16em] text-[#F6F1E7] transition-colors hover:bg-[#121D17]"
            >
              Reload Storefront
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
