import { report } from './report.js';

const ok = document.title === 'Second page' && window.location.pathname === '/second.html';
report('second-page', ok, `title "${document.title}" at ${window.location.pathname}`);
sessionStorage.setItem('visited-second', '1');
