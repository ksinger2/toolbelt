/* The site moved. Send people on, unless this browser has saved things here that would be left behind. */
if (location.hostname === 'ksinger2.github.io') {
  let saved = false;
  try { saved = JSON.parse(localStorage.getItem('toolbelt.mine') ?? '[]').length > 0 || !!JSON.parse(localStorage.getItem('toolbelt.teacher') ?? 'null'); } catch {}
  if (!saved) location.replace('https://toolbelt.backtoirl.com' + location.pathname.replace(/^\/toolbelt/, '') + location.hash);
}
