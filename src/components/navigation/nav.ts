import { BookImage, Clock3, FolderOpen, Heart, Image, MapPin, Search, Share2, ShieldCheck, Trash2, Workflow, type AppIcon } from '../ui/icons';

export interface NavEntry {
  to: string;
  label: string;
  icon: AppIcon;
  end?: boolean;
}

export const SIDEBAR_NAV: NavEntry[] = [
  { to: '/dashboard', label: 'Photos', icon: Image, end: true },
  { to: '/albums', label: 'Albums', icon: BookImage },
  { to: '/favorites', label: 'Favorites', icon: Heart },
  { to: '/recent', label: 'Recent', icon: Clock3 },
  { to: '/map', label: 'Places', icon: MapPin },
  { to: '/sharing', label: 'Sharing', icon: Share2 },
  { to: '/library', label: 'Library', icon: FolderOpen },
  { to: '/vault', label: 'Vault', icon: ShieldCheck },
  { to: '/automations', label: 'Automations', icon: Workflow },
  { to: '/trash', label: 'Trash', icon: Trash2 },
];

export const TAB_NAV: { left: NavEntry[]; right: NavEntry[] } = {
  left: [
    { to: '/dashboard', label: 'Photos', icon: Image, end: true },
    { to: '/albums', label: 'Albums', icon: BookImage },
  ],
  right: [
    { to: '/search', label: 'Search', icon: Search },
    { to: '/library', label: 'Library', icon: FolderOpen },
  ],
};
