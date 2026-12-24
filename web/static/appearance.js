// Apply theme before the stylesheet paints, without inline scripts.
try {
  const theme = localStorage.getItem('folby.site.theme')
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
} catch {}
