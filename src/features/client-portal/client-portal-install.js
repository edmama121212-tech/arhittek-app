// The install page and the installed app use the same public HTML shell.
(() => {
  const button = document.getElementById('install-button');
  const help = document.getElementById('install-help');
  let deferredPrompt = null;
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);

  function showHelp(message) {
    help.hidden = false;
    help.textContent = message;
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredPrompt = event;
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    showHelp('Откройте приложение «Заказчик» с главного экрана и войдите в кабинет.');
  });

  button.addEventListener('click', async () => {
    if (deferredPrompt) {
      const request = deferredPrompt;
      deferredPrompt = null;
      button.disabled = true;
      try {
        await request.prompt();
        if ((await request.userChoice).outcome === 'accepted') {
          showHelp('Откройте приложение «Заказчик» с главного экрана и войдите в кабинет.');
        }
        return;
      } catch {
        // The browser may dismiss the native prompt. The instructions still work.
      } finally {
        button.disabled = false;
      }
    }

    if (appleMobile) {
      showHelp('Откройте эту страницу в Safari. Нажмите «Поделиться», выберите «На экран “Домой”», включите «Открыть как веб-приложение» и нажмите «Добавить».');
    } else if (android) {
      showHelp('Откройте эту страницу в Chrome. В меню ⋮ выберите «Установить приложение» или «Добавить на главный экран».');
    } else {
      showHelp('Откройте ссылку на телефоне. На компьютере можно войти в кабинет прямо в браузере.');
    }
  });

  if ('serviceWorker' in navigator) {
    const worker = new URL('./client-portal-sw.js', location.href);
    // A file-path scope takes priority only for the customer page on this host.
    navigator.serviceWorker.register(worker, { scope: location.pathname }).catch(() => {});
  }
})();
