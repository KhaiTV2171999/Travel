const form = document.querySelector('#joinForm');
const errorBox = document.querySelector('#joinError');
try {
  const last = JSON.parse(localStorage.getItem('travel:lastTrip') || 'null');
  if (last && /^[a-z0-9][a-z0-9-]{2,63}$/.test(last.code)) {
    document.querySelector('#resumeTrip').hidden = false;
    document.querySelector('#resumeButton').textContent = last.group + ' · ' + last.name + ' →';
    document.querySelector('#resumeButton').addEventListener('click', () => { form.elements.code.value = last.code; form.requestSubmit(); });
  }
} catch { /* lần truy cập đầu hoặc bộ nhớ không khả dụng */ }
if (location.pathname.startsWith('/t/')) errorBox.textContent = 'Chuyến đi không tồn tại hoặc đã đóng. Hãy kiểm tra mã với người tổ chức.';
form.addEventListener('submit', async event => {
  event.preventDefault();
  const code = form.elements.code.value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(code)) { errorBox.textContent = 'Nhập mã gồm 3–64 chữ, số hoặc dấu gạch ngang.'; return; }
  const button = form.querySelector('button'); button.disabled = true; button.textContent = 'Đang tìm chuyến đi…'; errorBox.textContent = '';
  try {
    const response = await fetch('/api/trips/' + encodeURIComponent(code));
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || 'Không tìm thấy chuyến đi');
    location.assign('/t/' + code);
  } catch (error) { errorBox.textContent = error.message; button.disabled = false; button.textContent = 'Vào chuyến đi →'; }
});
