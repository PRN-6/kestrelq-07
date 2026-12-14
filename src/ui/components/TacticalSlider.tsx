interface TacticalSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  formatValue?: (val: number) => string;
  onChange: (value: number) => void;
}

export function TacticalSlider({
  label,
  value,
  min,
  max,
  step,
  formatValue,
  onChange,
}: TacticalSliderProps) {
  const display = formatValue ? formatValue(value) : value.toFixed(2);
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between font-mono text-[11px] tracking-[0.1em] uppercase">
        <span className="text-[#b8b6ad]">{label}</span>
        <span className="text-[#d4942a]">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none border border-[#353d37] bg-[#161a17] accent-[#6a7a5a]"
      />
    </label>
  );
}
