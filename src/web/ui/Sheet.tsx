import { Drawer } from '@base-ui/react/drawer';
import type { ReactNode } from 'react';
import { IconButton } from './Button';
import s from './sheet.module.css';

/** A sheet from the bottom on a phone, a panel at the side on a desktop. Drag or press Escape to put it away. */
export function Sheet({ open, onClose, title, children, tall = false }: { open: boolean; onClose(): void; title?: string; children: ReactNode; tall?: boolean }) {
  return <Drawer.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
    <Drawer.Portal>
      <Drawer.Backdrop className={s.veil} />
      <Drawer.Viewport className={s.place}>
        <Drawer.Popup className={s.sheet} data-tall={tall || undefined}>
          <div className={s.grip} aria-hidden />
          <Drawer.Content className={s.body}>
            {title && <header className={s.head}><Drawer.Title className={s.title}>{title}</Drawer.Title><Drawer.Close render={<IconButton icon="close" label="Close" />} /></header>}
            {children}
          </Drawer.Content>
        </Drawer.Popup>
      </Drawer.Viewport>
    </Drawer.Portal>
  </Drawer.Root>;
}
