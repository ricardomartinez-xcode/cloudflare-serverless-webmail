(() => {
  const toggle = document.getElementById('hosting-password-toggle');
  const password = document.getElementById('login-password');
  if (!toggle || !password) return;
  const update = (visible) => {
    password.type = visible ? 'text' : 'password';
    toggle.querySelector('img').src = visible ? '/icons/eye-off.svg' : '/icons/eye.svg';
    toggle.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
    toggle.setAttribute('aria-pressed', String(visible));
  };
  toggle.addEventListener('click', () => update(password.type === 'password'));
  document.getElementById('login-form').addEventListener('submit', () => update(false), {capture: true});
  new MutationObserver(() => { if (document.getElementById('login-form').hidden) update(false); }).observe(document.getElementById('login-form'), {attributes: true, attributeFilter:['hidden']});
})();
