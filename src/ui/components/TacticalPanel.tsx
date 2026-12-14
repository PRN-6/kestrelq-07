import type { ReactNode } from 'react';

interface TacticalPanelProps {
  title?: string;
  subtitle?: string;
  badge?: string;
  onClose?: () => void;
  footer?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

export function TacticalPanel({
  title,
  subtitle,
  badge,
  onClose,
  footer,
  className = '',
  bodyClassName = '',
  children,
}: TacticalPanelProps) {
  return (
    <div
      className={`relative flex flex-col border border-[#353d37] bg-[#101311]/95 text-[#e6e4dc] shadow-2xl ${className}`}
    >
      {/* Precision corner registration ticks */}
      <span className="pointer-events-none absolute -top-px -left-px h-2 w-2 border-t-2 border-l-2 border-[#879974]" />
      <span className="pointer-events-none absolute -top-px -right-px h-2 w-2 border-t-2 border-r-2 border-[#879974]" />
      <span className="pointer-events-none absolute -bottom-px -left-px h-2 w-2 border-b-2 border-l-2 border-[#879974]" />
      <span className="pointer-events-none absolute -bottom-px -right-px h-2 w-2 border-b-2 border-r-2 border-[#879974]" />

      {(title || badge || onClose) && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#252b27] bg-[#161a17] px-4 py-2.5">
          <div className="min-w-0">
            {title && (
              <h2 className="truncate font-mono text-xs font-semibold tracking-[0.18em] text-[#e6e4dc] uppercase">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 truncate font-mono text-[10px] tracking-[0.12em] text-[#7f8078] uppercase">
                {subtitle}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {badge && (
              <span className="border border-[#556348] bg-[#1d241b] px-2 py-0.5 font-mono text-[10px] tracking-[0.15em] text-[#879974] uppercase">
                {badge}
              </span>
            )}
            {onClose && (
              <button
                type="button"
                aria-label="Close"
                title="Close (ESC)"
                onClick={onClose}
                className="flex h-6 w-6 cursor-pointer items-center justify-center border border-[#353d37] bg-[#111412] text-[#b8b6ad] transition-colors hover:border-[#d4942a] hover:text-[#e8aa42]"
              >
                <svg
                  aria-hidden="true"
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="square"
                >
                  <path d="M2.5 2.5 9.5 9.5M9.5 2.5 2.5 9.5" />
                </svg>
              </button>
            )}
          </div>
        </div>
      )}

      <div className={`min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 ${bodyClassName}`}>
        {children}
      </div>

      {footer && (
        <div className="shrink-0 border-t border-[#252b27] bg-[#131714] px-4 py-3">{footer}</div>
      )}
    </div>
  );
}
