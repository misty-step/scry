import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { Switch as Base } from '@base-ui/react/switch';
import { useId, type ComponentProps, type ReactNode } from 'react';
import s from './field.module.css';

/** One line to type into. The label is always there for a screen reader; `showLabel` prints it. */
export function Input({ label, showLabel, end, className = '', ...rest }: ComponentProps<'input'> & { label: string; showLabel?: boolean; end?: ReactNode }) {
  const id = useId();
  return <div className={`${s.field} ${className}`}><label htmlFor={id} className={showLabel ? s.label : 'sr'}>{label}</label><div className={s.box}><input id={id} {...rest} />{end}</div></div>;
}

export const Switch = ({ on, onChange, label, disabled, id }: { on: boolean; onChange(on: boolean): void; label: string; disabled?: boolean; id?: string }) =>
  <Base.Root className={s.switch} checked={on} onCheckedChange={onChange} disabled={disabled} aria-label={label} id={id}><Base.Thumb className={s.thumb} /></Base.Root>;

/** Two to four choices where one always holds. */
export const Segments = <T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly { value: T; label: ReactNode }[]; onChange(value: T): void; label: string }) =>
  <RadioGroup className={s.segments} value={value} onValueChange={(v) => onChange(v as T)} aria-label={label}>{options.map((o) => <Radio.Root key={o.value} value={o.value} className={s.segment}>{o.label}</Radio.Root>)}</RadioGroup>;
