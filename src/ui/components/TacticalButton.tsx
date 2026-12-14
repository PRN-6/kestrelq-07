import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'amber' | 'danger';

interface TacticalButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  hotkey?: string;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'border-[#6a7a5a] bg-[#242c21] text-[#e6e4dc] hover:bg-[#313c2d] hover:border-[#879974]',
  secondary:
    'border-[#353d37] bg-[#151916] text-[#b8b6ad] hover:bg-[#1e2420] hover:border-[#556348] hover:text-[#e6e4dc]',
  amber: 'border-[#9c6c25] bg-[#271e12] text-[#e8aa42] hover:bg-[#382b18] hover:border-[#d4942a]',
  danger: 'border-[#8a372c] bg-[#261412] text-[#e6b3ab] hover:bg-[#3a1c19] hover:border-[#c84b3b]',
};

export function TacticalButton({
  variant = 'secondary',
  hotkey,
  className = '',
  children,
  ...props
}: TacticalButtonProps) {
  return (
    <button
      type="button"
      className={`group flex w-full cursor-pointer items-center justify-between border px-3.5 py-2.5 font-mono text-xs tracking-[0.14em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    >
      <span className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 bg-current opacity-65 transition-opacity group-hover:opacity-100" />
        <span>{children}</span>
      </span>
      {hotkey && (
        <span className="border border-current/30 px-1.5 py-0.5 text-[10px] opacity-75">
          {hotkey}
        </span>
      )}
    </button>
  );
}
