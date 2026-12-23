import { Menu as Base } from '@base-ui/react/menu';
import { Fragment, type ReactElement } from 'react';
import { Icon, type IconName } from './Icon';
import s from './menu.module.css';

export interface MenuItem { label: string; icon?: IconName; run(): void; disabled?: boolean; /** A gap above it, for what stands apart. */ apart?: boolean }
/** What else can be done here, opened from `children`, which must be one button. */
export function Menu({ items, children, side = 'bottom', align = 'end' }: { items: (MenuItem | false | null | undefined)[]; children: ReactElement; side?: 'top' | 'bottom'; align?: 'start' | 'end' }) {
  return <Base.Root modal={false}>
    <Base.Trigger render={children} />
    <Base.Portal><Base.Positioner className={s.place} side={side} align={align} sideOffset={6} collisionPadding={12}><Base.Popup className={s.menu}>
      {items.filter((i): i is MenuItem => !!i).map((i) => <Fragment key={i.label}>{i.apart && <div className={s.gap} aria-hidden />}<Base.Item className={s.item} disabled={i.disabled} onClick={i.run}>{i.icon && <Icon name={i.icon} size={19} />}{i.label}</Base.Item></Fragment>)}
    </Base.Popup></Base.Positioner></Base.Portal>
  </Base.Root>;
}
