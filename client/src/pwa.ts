// Lets phones and computers install the website as an app. Skipped by the development server.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('The offline page could not be set up.', error));
  });
}
