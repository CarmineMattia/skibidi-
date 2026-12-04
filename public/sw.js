/* Pizzeria Ambrosia — worker minimo per l'installazione web.
   Non mette in cache le pagine: la rete resta la fonte, così un ordine
   non resta su una versione vecchia dell'app. */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  /* Il listener è richiesto perché il browser offra «Installa». */
});
