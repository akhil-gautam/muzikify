import type { Instrument } from '../audio/instruments.ts'

interface Props {
  instrument: Instrument
  values: number[]
  onChange(index: number, value: number): void
  onReset(): void
}

/** The controls that belong to the chosen instrument. */
export function InstrumentPanel({ instrument, values, onChange, onReset }: Props) {
  return (
    <div className="panel" role="group" aria-label={`${instrument.name} controls`}>
      {instrument.controls.map((control, i) => control.kind === 'slider' ? (
        <label className="setting" key={control.label}>
          <span>{control.label}</span>
          <span className="row">
            {control.ends[0]}
            <input type="range" min="0" max="1" step="0.01" value={values[i]} aria-label={control.label}
              onChange={(e) => onChange(i, Number(e.target.value))} />
            {control.ends[1]}
          </span>
        </label>
      ) : (
        <div className="setting" role="group" aria-label={control.label} key={control.label}>
          <span>{control.label}</span>
          <div className="row choices">
            {control.options.map(({ label, value }) => (
              <button key={label} aria-pressed={values[i] === value} onClick={() => onChange(i, value)}>{label}</button>
            ))}
          </div>
        </div>
      ))}
      <button className="reset" onClick={onReset} disabled={instrument.controls.every((c, i) => c.initial === values[i])}>
        Reset
      </button>
    </div>
  )
}
