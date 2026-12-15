(function () {
  var path = location.pathname;
  var chat = /^\/b\/[^/]+\/c\/([^/]+)$/.exec(path);
  var own = /^\/(?:needs-you|search|doctor)?$|^\/g\/[^/]+$|^\/b\/[^/]+(?:\/chats)?$/.test(path);
  if (!chat && !own) return;
  var id = null;
  if (chat) {
    try {
      id = decodeURIComponent(chat[1]);
    } catch (e) {
      return;
    }
  }
  var url = '/api/v1/workspace' + (id === null ? '' : '?chat=' + encodeURIComponent(id));
  var epoch = null;
  try {
    epoch = localStorage.getItem('botroom-cache-epoch');
  } catch (e) {
    return;
  }
  window.__botroomEarlyRead = {
    path: url,
    started: Date.now(),
    epoch: epoch,
    read: fetch(url, { method: 'GET' })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (body) {
        return body && body.data !== undefined ? body.data : null;
      })
      .catch(function () {
        return null;
      }),
  };
})();
