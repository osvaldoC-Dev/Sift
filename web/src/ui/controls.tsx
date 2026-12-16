import type { ReactNode } from "react";

/** Escolha entre poucas opções (tema, largura…). */
export function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={`seg-btn${value === k ? " on" : ""}`} onClick={() => onChange(k)}>{text}</button>
      ))}
    </div>
  );
}

/** Interruptor ligado/desligado. */
export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`switch${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><span className="knob" /></button>
  );
}

/** Uma linha de definição: nome e descrição à esquerda, controlo à direita. */
export function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text"><div className="set-title">{title}</div>{hint && <div className="set-hint">{hint}</div>}</div>
      {children !== undefined && <div className="set-control">{children}</div>}
    </div>
  );
}

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="set-sec">
      <h2 className="set-h2">{title}</h2>
      {hint && <p className="set-sec-hint">{hint}</p>}
      {children}
    </section>
  );
}
