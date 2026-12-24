// One line per result. The build jobs read these lines from the phone's log and fail on anything but OK.
export function report(name, ok, detail, required = true) {
  console.log(`SELFCHECK ${name} ${ok ? 'OK' : 'FAIL'} ${detail}`);
  const list = document.getElementById('results');
  if (!list) return;
  const id = `result-${name}`;
  let line = document.getElementById(id);
  if (!line) {
    line = document.createElement('li');
    line.id = id;
    list.appendChild(line);
  }
  line.className = ok ? 'ok' : 'bad';
  line.textContent = `${ok ? '✓' : '✗'} ${name}: ${detail}${required ? '' : ' (for information)'}`;
}
