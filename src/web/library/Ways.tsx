import { useLocation } from 'wouter';
import { IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';

/** The ways to the rest of Scry that most days nobody needs. */
export function Ways() {
  const [, go] = useLocation();
  return <Menu items={[
    { label: 'Hands-free', icon: 'mic', run: () => go('/hands-free') },
    { label: 'Bring things in', icon: 'attach', run: () => go('/bring') },
    { label: 'Everything as text', icon: 'copy', run: () => go('/declaration') },
    { label: 'Settings', icon: 'settings', run: () => go('/settings'), apart: true },
  ]}><IconButton icon="more" label="More" /></Menu>;
}
