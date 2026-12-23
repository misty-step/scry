import type { ComponentProps, ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import { Page, Section } from '../ui/Page';
import s from './settings.module.css';

/** A page whose words fade out under the icons at the top as it scrolls. */
export const Screen = ({ children, ...rest }: ComponentProps<typeof Page>) => <Page {...rest}><div className={s.edge} aria-hidden />{children}</Page>;
/** A section of settings, with room between rows that say more than one line. */
export const Part = ({ children, ...rest }: { title: string; id?: string; end?: ReactNode; children: ReactNode }) => <Section {...rest}><div className={s.rows}>{children}</div></Section>;

export interface Choice { value: string; label: string; /** What it is called once chosen, if that is shorter. */ short?: string }
/** One of many, with the phone's own list. Room for any number, in the space of the one that holds. */
export function Pick({ id, label, value, options, groups = [], onChange }: { id?: string; label: string; value: string; options: Choice[]; groups?: { name: string; options: Choice[] }[]; onChange(value: string): void }) {
  const line = (o: Choice) => <option key={o.value} value={o.value}>{o.label}</option>, now = [...options, ...groups.flatMap((g) => g.options)].find((o) => o.value === value);
  return <span className={s.pick}><span aria-hidden>{now?.short ?? now?.label ?? value}</span><Icon name="down" size={18} />
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(line)}{groups.map((g) => <optgroup key={g.name} label={g.name}>{g.options.map(line)}</optgroup>)}</select></span>;
}
