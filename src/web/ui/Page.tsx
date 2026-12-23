import type { ReactNode } from 'react';
import { Nav } from './Nav';
import s from './page.module.css';

/** The frame of every page that scrolls: a topic, an idea, settings. `back` is where the arrow goes on a phone. */
export const Page = ({ title, back = '/library', end, wide, children, font }: { title?: ReactNode; back?: string; /** Icons at the top right. */ end?: ReactNode; wide?: boolean; children?: ReactNode; /** For a title that fades: fade(recall). */ font?: string }) =>
  <main className={s.page} data-wide={wide || undefined}><Nav back={back} end={end} />{title && <h1 className={s.title} style={font ? { fontFamily: font } : undefined}>{title}</h1>}{children}</main>;

export const Section = ({ title, end, id, children }: { title?: string; end?: ReactNode; id?: string; children: ReactNode }) =>
  <section className={s.section} id={id}>{title && <header className={s.head}><h2>{title}</h2>{end}</header>}{children}</section>;

/** One setting or fact: its name at the left, what it is or changes at the right. `note` only when the name cannot say it alone. */
export const Row = ({ name, note, children, htmlFor }: { name: ReactNode; note?: ReactNode; children?: ReactNode; htmlFor?: string }) =>
  <div className={s.row}><label className={s.name} htmlFor={htmlFor}>{name}{note && <small>{note}</small>}</label><div className={s.value}>{children}</div></div>;
