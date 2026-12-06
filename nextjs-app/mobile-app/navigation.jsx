import React, { useMemo, useSyncExternalStore } from 'react';

const NAVIGATION_EVENT = 'pathwise:navigate';

const subscribe = (callback) => {
  window.addEventListener(NAVIGATION_EVENT, callback);
  window.addEventListener('popstate', callback);
  return () => {
    window.removeEventListener(NAVIGATION_EVENT, callback);
    window.removeEventListener('popstate', callback);
  };
};

function route() {
  const hash = window.location.hash.slice(1);
  return hash.startsWith('/m') ? hash : '/m';
}

function navigate(href, replace = false) {
  if (href === route()) return;
  window.history[replace ? 'replaceState' : 'pushState'](null, '', `#${href}`);
  window.dispatchEvent(new Event(NAVIGATION_EVENT));
  window.scrollTo(0, 0);
}

const router = {
  push: navigate,
  replace: (href) => navigate(href, true),
  back: () => window.history.back(),
  prefetch: () => {},
};

export const useRouter = () => router;
export const usePathname = () => useSyncExternalStore(subscribe, route).split('?')[0];
export function useSearchParams() {
  const value = useSyncExternalStore(subscribe, route);
  return useMemo(() => new URLSearchParams(value.split('?')[1]), [value]);
}
export function useParams() {
  const pathname = usePathname();
  return useMemo(() => ({ id: pathname.match(/^\/m\/projects\/(\d+)$/)?.[1] }), [pathname]);
}

export default function Link({ href, children, onClick, prefetch: _prefetch, ...props }) {
  const local = typeof href === 'string' && href.startsWith('/m');
  return (
    <a
      {...props}
      href={local ? `#${href}` : href}
      onClick={(event) => {
        onClick?.(event);
        if (local && !event.defaultPrevented && event.button === 0 &&
            !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          navigate(href);
        }
      }}
    >{children}</a>
  );
}
