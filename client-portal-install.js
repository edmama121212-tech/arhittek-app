// The install page and the installed app use the same public HTML shell.
(() => {
  const button = document.getElementById('install-button');
  const login = document.getElementById('installer-login');
  const help = document.getElementById('install-help');
  let deferredPrompt = null;
  let prompting = false;
  let accepted = false;
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  let manualHelp = help.textContent;
  let acceptedHelp = 'Откройте кабинет с главного экрана, когда появится иконка «Заказчик».';
  if (appleMobile) {
    manualHelp = 'Откройте ссылку в Safari. Нажмите «Поделиться» → «На экран „Домой“» → «Добавить». Если есть пункт «Открыть как веб-приложение», включите его перед добавлением.';
  } else if (android) {
    manualHelp = 'В Chrome нажмите «Войти в кабинет», затем ⋮ → «Установить и создать ярлык» (или «Добавить на главный экран»). Если установка недоступна, выберите «Создать ярлык».';
    acceptedHelp += ' Если иконка не появилась, нажмите «Войти в кабинет» и создайте ярлык в Chrome.';
  }

  function updateActions() {
    button.hidden = !deferredPrompt && !prompting;
    button.disabled = prompting;
    login.classList.toggle('quiet', !button.hidden);
    help.textContent = accepted ? acceptedHelp :
      button.hidden ? manualHelp : 'Нажмите «Добавить на экран» и подтвердите установку.';
  }
  updateActions();

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    if (appleMobile) return;
    accepted = false;
    deferredPrompt = event;
    updateActions();
  });
  window.addEventListener('appinstalled', () => {
    accepted = true;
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
      if ((await request.userChoice).outcome === 'accepted') accepted = true;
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
