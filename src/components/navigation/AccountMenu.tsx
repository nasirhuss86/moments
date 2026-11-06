import type { ReactNode, RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { LayoutDashboard, LogOut, Monitor, Moon, Settings, Share2, Sun, Trash2 } from 'lucide-react';
import { usePreferences, useThemePref } from '../../stores/preferences';
import { useSession } from '../../stores/session';
import { Menu, type MenuEntry } from '../ui/Menu';

type TriggerProps = {
  ref: RefObject<HTMLButtonElement | null>;
  onClick: (e: React.MouseEvent) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
};

export function AccountMenu({ trigger, align = 'end' }: { trigger: (p: TriggerProps) => ReactNode; align?: 'start' | 'end' }) {
  const navigate = useNavigate();
  const theme = useThemePref();
  const setTheme = usePreferences((s) => s.setTheme);
  const account = useSession((s) => s.account);
  const logout = useSession((s) => s.logout);

  const items: MenuEntry[] = [
    { label: 'Settings', icon: Settings, onSelect: () => navigate('/settings') },
    { label: 'Sharing', icon: Share2, onSelect: () => navigate('/sharing') },
    { label: 'Trash', icon: Trash2, onSelect: () => navigate('/trash') },
    'separator',
    { label: 'Light', icon: Sun, checked: theme === 'light', onSelect: () => setTheme('light') },
    { label: 'Dark', icon: Moon, checked: theme === 'dark', onSelect: () => setTheme('dark') },
    { label: 'Match system', icon: Monitor, checked: theme === 'system', onSelect: () => setTheme('system') },
    'separator',
    { label: 'Sign out', icon: LogOut, danger: true, onSelect: () => void logout().then(() => navigate('/login', { replace: true })) },
  ];

  return <Menu items={items} trigger={trigger} align={align} width={232} title={account ? `@${account.username}` : undefined} />;
}
