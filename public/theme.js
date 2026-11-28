(() => {
  const storageKey = 'voice-theme';
  const themes = ['system', 'light', 'dark'];
  let preference = 'system';

  try {
    const saved = localStorage.getItem(storageKey);
    if (themes.includes(saved)) preference = saved;
  } catch {
    // The current tab can still change theme when storage is unavailable.
  }

  const prefersDark = matchMedia('(prefers-color-scheme: dark)');

  function applyTheme() {
    const systemTheme = prefersDark.matches ? 'dark' : 'light';
    const { dataset } = document.documentElement;
    dataset.theme = preference === 'system' ? systemTheme : preference;
    dataset.themePreference = preference;
    const action = dataset.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
    document.getElementById('theme')?.setAttribute('aria-label', action);
  }

  applyTheme();
  prefersDark.addEventListener('change', applyTheme);

  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme');
    if (!button) return;
    applyTheme();
    button.addEventListener('click', () => {
      preference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      try {
        localStorage.setItem(storageKey, preference);
      } catch {
        // Theme switching remains available for the current tab.
      }
    });
  });
})();
