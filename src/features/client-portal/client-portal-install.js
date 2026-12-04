// The install page and the installed app use the same public HTML shell.
(() => {
  const button = document.getElementById('install-button');
  const login = document.getElementById('installer-login');
  const help = document.getElementById('install-help');
  let deferredPrompt = null;
  let prompting = false;
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  help.hidden = !appleMobile;
  function updateActions() {
    button.hidden = !deferredPrompt && !prompting;
    button.disabled = prompting;
    login.classList.toggle('quiet', !button.hidden);
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    if (appleMobile) return;
    deferredPrompt = event;
    updateActions();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    updateActions();
  });

  button.addEventListener('click', async () => {
    if (!deferredPrompt || prompting) return;
    const request = deferredPrompt;
    deferredPrompt = null;
    prompting = true;
    updateActions();
    try {
      await request.prompt();
      await request.userChoice;
    } catch {
      // The browser owns installation and can cancel or block it.
    } finally {
      prompting = false;
      updateActions();
    }
  });

  if ('serviceWorker' in navigator) {
    const worker = new URL('./client-portal-sw.js', location.href);
    // A file-path scope takes priority only for the customer page on this host.
    navigator.serviceWorker.register(worker, { scope: location.pathname }).catch(() => {});
  }
})();
