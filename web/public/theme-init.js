(function () {
  try {
    var saved = localStorage.getItem('botroom.theme');
    var dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    if (saved === 'system' || !saved) dark = matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle(
      'accent-neutral',
      localStorage.getItem('botroom.accent') === 'neutral',
    );
    document.documentElement.classList.toggle(
      'reduce-motion',
      localStorage.getItem('botroom.motion') === 'reduce',
    );
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();
