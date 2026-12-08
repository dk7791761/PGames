// Copy into Assets/Plugins/WebGL/ unchanged. The build runs same-origin inside
// the PI-GAMING stage's frame, so messages go to our own origin, never "*".
mergeInto(LibraryManager.library, {
  PiBridge_Post: function (ptr) {
    var json = UTF8ToString(ptr);
    try {
      var msg = JSON.parse(json);
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, window.location.origin);
      }
    } catch (e) {
      console.warn("PiBridge_Post failed", e);
    }
  }
});
