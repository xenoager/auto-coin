function showModal(title, body){
  const m = document.getElementById('modal');
  document.getElementById('modal-title').innerText = title || '알림';
  document.getElementById('modal-body').innerText = body || '';
  m.classList.remove('hidden');
}
function hideModal(){
  document.getElementById('modal').classList.add('hidden');
}
window._modal = { show: showModal, hide: hideModal };
