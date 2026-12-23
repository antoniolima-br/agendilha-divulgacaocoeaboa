// Remove the old Workbox cache as soon as this service worker takes over.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('supabase-api-cache'));
});
