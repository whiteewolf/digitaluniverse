'use strict';
document.getElementById('year').textContent = String(new Date().getFullYear());
fetch('/api/site',{cache:'no-store'}).then(r=>r.json()).then(data=>{
  const shift=document.getElementById('shiftLink'),motor=document.getElementById('motorLink');
  if(data.shiftUrl && /^https:\/\//.test(data.shiftUrl)) shift.href=data.shiftUrl;
  if(data.motorUrl && /^https:\/\//.test(data.motorUrl)) { motor.href=data.motorUrl;motor.textContent='Отвори MotorVault ↗';motor.removeAttribute('aria-disabled');motor.target='_blank';motor.rel='noopener noreferrer'; }
}).catch(()=>{});
if('IntersectionObserver' in window){const obs=new IntersectionObserver((entries)=>{entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add('visible');obs.unobserve(e.target);}})},{threshold:.08});document.querySelectorAll('.reveal').forEach(e=>obs.observe(e));}else document.querySelectorAll('.reveal').forEach(e=>e.classList.add('visible'));
