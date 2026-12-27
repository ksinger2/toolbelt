/* shared by the main page and the privacy page */
const $ = id => document.getElementById(id);
const FORMS = 'https://dupzcmjssihqdzbidqxu.supabase.co/functions/v1/toolbelt-teach';
const LIVE_SITE = 'toolbelt.backtoirl.com';
const post = async body => { const r = await fetch(FORMS, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error), {status:r.status}); return j; };
/* a small sum for the browser, so that bots can't send thousands of forms cheaply */
async function solve() {
  const {puzzle, bits} = await (await fetch(FORMS + '?puzzle')).json(), enc = new TextEncoder();
  for (let n = 0; ; n += 256) {
    const got = await Promise.all(Array.from({length:256}, async (_, i) => { const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${puzzle}:${n + i}`))); return ((h[0] << 16) | (h[1] << 8) | h[2]) >>> (24 - bits) === 0; }));
    const i = got.indexOf(true); if (i >= 0) return {puzzle, answer:String(n + i)};
  }
}
/* sends one form; shows what went wrong beside its button */
async function submit(form, body) {
  const b = form.querySelector('.go'), err = form.querySelector('[role=alert]'), was = b.textContent;
  err.hidden = true; b.disabled = true; b.textContent = 'Sending…';
  try { return await post({...body, website:form.querySelector('.trap input').value, ...await solve()}); }
  catch (e) { err.hidden = false; err.textContent = e.status === 429 ? 'That\'s a lot of tries. Please wait an hour and try again.' : e.status === 400 ? 'Something looks off. Check your answers and try again.' : location.hostname.includes('claude') ? `This is a preview. Use the form at ${LIVE_SITE}` : 'That wasn\'t sent. Check your connection and try again.'; return null; }
  finally { b.disabled = false; b.textContent = was; }
}
const wrong = (form, msg, id) => { const err = form.querySelector('[role=alert]'); err.hidden = false; err.textContent = msg; $(id).focus(); };
const isEmail = v => /^\S+@\S+\.\S+$/.test(v);
