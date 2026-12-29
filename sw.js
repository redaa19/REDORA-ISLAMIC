/* REDORA Service Worker — Notification click routing, Web Push receiver & safe lightweight offline shell */
const CACHE_NAME = 'redora-shell-v2';
const SHELL_URLS = ['/', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(SHELL_URLS.map((u) => cache.add(u)))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function resolveSafeTargetUrl(data) {
  const fallbackRoute = (data && typeof data.route === 'string' && /^[a-z0-9_-]+$/i.test(data.route))
    ? data.route
    : 'islamic';
  const fallbackUrl = `/?route=${encodeURIComponent(fallbackRoute)}`;
  if (!data || typeof data.url !== 'string' || !data.url.trim()) {
    return { url: fallbackUrl, route: fallbackRoute };
  }
  try {
    const parsed = new URL(data.url, self.location.origin);
    if (parsed.origin !== self.location.origin) {
      return { url: fallbackUrl, route: fallbackRoute };
    }
    return { url: `${parsed.pathname}${parsed.search}${parsed.hash}` || fallbackUrl, route: fallbackRoute };
  } catch {
    return { url: fallbackUrl, route: fallbackRoute };
  }
}

// Handle direct notification display messages from the REDORA app tab
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'REDORA_SHOW_NOTIFICATION') return;
  const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'REDORA';
  const route = typeof payload.route === 'string' && /^[a-z0-9_-]+$/i.test(payload.route)
    ? payload.route
    : 'islamic';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: typeof payload.tag === 'string' ? payload.tag : 'redora-reminder',
    dir: payload.dir === 'rtl' ? 'rtl' : 'ltr',
    lang: payload.lang === 'ar' ? 'ar' : 'en',
    renotify: false,
    data: {
      route,
      url: typeof payload.url === 'string' ? payload.url : `/?route=${encodeURIComponent(route)}`,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// Handle genuine server-sent Web Push notifications (when a VAPID push backend is configured)
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = parsed && typeof parsed === 'object' ? parsed : { body: String(parsed ?? '') };
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }
  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'REDORA';
  const route = typeof payload.route === 'string' && /^[a-z0-9_-]+$/i.test(payload.route)
    ? payload.route
    : 'islamic';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: typeof payload.tag === 'string' ? payload.tag : 'redora-push',
    dir: payload.dir === 'rtl' ? 'rtl' : 'ltr',
    lang: payload.lang === 'ar' ? 'ar' : 'en',
    data: {
      route,
      url: typeof payload.url === 'string' ? payload.url : `/?route=${encodeURIComponent(route)}`,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// Navigate to the relevant REDORA section when a user clicks a notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url: targetUrl, route } = resolveSafeTargetUrl(event.notification.data);

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({ type: 'REDORA_NAVIGATE', route, url: targetUrl });
          if ('navigate' in client && typeof client.navigate === 'function' && targetUrl !== '/') {
            // Best-effort navigation only if URL differs from base
            return client.focus();
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

// Network-first for navigation; stale-while-revalidate for built same-origin static assets.
// Never cache audio streams, MP3s, or dynamic API traffic.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/audio/') || url.pathname.endsWith('.mp3')) return;
  if (url.pathname.startsWith('/rest/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/').then((res) => res || Response.error()))
    );
    return;
  }

  // Safe caching for versioned built JS/CSS assets & app icons/manifest
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    url.pathname === '/icon.svg' ||
    url.pathname === '/manifest.webmanifest' ||
    /\.(js|css|svg|png|jpg|jpeg|webp|woff2?)$/i.test(url.pathname);

  if (isStaticAsset) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') {
              void cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => cached || Response.error());
        return cached || networkPromise;
      })
    );
  }
});
