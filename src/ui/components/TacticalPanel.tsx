import type { ReactNode } from 'react';

interface TacticalPanelProps {
  title?: string;
  subtitle?: string;
  badge?: string;
  className?: string;
  children: ReactNode;
}

export function TacticalPanel({
  title,
  subtitle,
  badge,
  className = '',
  children,
}: TacticalPanelProps) {
  return (
    <div
      className={`relative border border-[#353d37] bg-[#101311]/95 text-[#e6e4dc] shadow-2xl ${className}`}
    >
      {/* Precision corner registration ticks */}
      <span className="pointer-events-none absolute -top-px -left-px h-2 w-2 border-t-2 border-l-2 border-[#879974]" />
      <span className="pointer-events-none absolute -top-px -right-px h-2 w-2 border-t-2 border-r-2 border-[#879974]" />
      <span className="pointer-events-none absolute -bottom-px -left-px h-2 w-2 border-b-2 border-l-2 border-[#879974]" />
      <span className="pointer-events-none absolute -bottom-px -right-px h-2 w-2 border-b-2 border-r-2 border-[#879974]" />

      {(title || badge) && (
        <div className="flex items-center justify-between border-b border-[#252b27] bg-[#161a17] px-4 py-2.5">
          <div>
            {title && (
              <h2 className="font-mono text-xs font-semibold tracking-[0.18em] text-[#e6e4dc] uppercase">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-0.5 font-mono text-[10px] tracking-[0.12em] text-[#7f8078] uppercase">
                {subtitle}
              </p>
            )}
          </div>
          {badge && (
            <span className="border border-[#556348] bg-[#1d241b] px-2 py-0.5 font-mono text-[10px] tracking-[0.15em] text-[#879974] uppercase">
              {badge}
            </span>
          )}
        </div>
      )}

      <div className="p-4">{children}</div>
    </div>
  );
}
