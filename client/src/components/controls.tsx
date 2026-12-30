/** Petits contrôles réutilisables (champs numériques, sliders). */
import React from 'react';

export interface FieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  precision?: number;
  disabled?: boolean;
}

/** Curseur + valeur numérique éditable, typique des inspecteurs DaVinci. */
export function SliderField({ label, value, onChange, min = 0, max = 1, step = 0.01, suffix = '', precision = 2, disabled }: FieldProps) {
  const shown = Number.isFinite(value) ? value.toFixed(precision) : '0';
  return (
    <label className={`field ${disabled ? 'disabled' : ''}`}>
      <span className="field-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange((min + max) / 2)}
      />
      <span className="field-value">
        <input
          type="number"
          value={shown}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
          }}
        />
        {suffix}
      </span>
    </label>
  );
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  small?: boolean;
}

export function Btn({ active, variant = 'default', small, className = '', ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={`btn ${variant} ${active ? 'active' : ''} ${small ? 'small' : ''} ${className}`}
      {...rest}
    />
  );
}

/** Badge de statut coloré. */
export function Pill({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'error' | 'info' }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}
