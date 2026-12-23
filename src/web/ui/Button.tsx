import type { ComponentProps } from 'react';
import s from './button.module.css';
import { Icon, type IconName } from './Icon';

type Press = ComponentProps<'button'> & { /** Where it goes. It is then a real link that looks the same: `<Link href asChild>` around it gives it one. */ href?: string };
const Press = ({ href, ...rest }: Press) => (href === undefined ? <button type="button" {...rest} /> : <a href={href} {...(rest as ComponentProps<'a'>)} />);

interface Props extends Press {
  /** main: the one thing to do here · soft: beside it · bare: quiet words */
  look?: 'main' | 'soft' | 'bare';
  size?: 'big' | 'small';
  wide?: boolean;
  busy?: boolean;
}
export const Button = ({ look = 'soft', size = 'big', wide, busy, className = '', disabled, ...rest }: Props) =>
  <Press {...rest} disabled={disabled || busy} aria-busy={busy} data-look={look} data-size={size} data-wide={wide || undefined} className={`${s.button} ${className}`} />;

export const IconButton = ({ icon, label, className = '', ...rest }: Omit<Press, 'children'> & { icon: IconName; label: string }) =>
  <Press {...rest} aria-label={label} title={label} className={`${s.icon} ${className}`}><Icon name={icon} /></Press>;
