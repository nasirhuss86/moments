import { useEffect } from 'react';
import { resolvedDark, useThemePref } from '../stores/preferences';

/** Applies the theme class to <html>. The inline script in index.html does the first paint. */
export function useThemeSync() {
  const theme = useThemePref();

  useEffect(() => {
    const apply = () => {
      const root = document.documentElement;
      const dark = resolvedDark(theme);
      if (root.classList.contains('dark') === dark) return;
      root.classList.add('theme-transition');
      root.classList.toggle('dark', dark);
      root.style.colorScheme = dark ? 'dark' : 'light';
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', dark ? '#111116' : '#FAFAFE');
      window.setTimeout(() => root.classList.remove('theme-transition'), 320);
    };
    apply();
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

export function useIsDark() {
  const theme = useThemePref();
  return resolvedDark(theme);
}
