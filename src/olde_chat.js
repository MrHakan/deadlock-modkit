"use strict";

// Panorama glue for the chat box (panorama/layout/chat.xml). The chat's TextEntry calls
// DLModOldeChat.submit() on Enter instead of the game's CitadelChatInputSubmitted event: the
// message is rewritten in place, then the game's own event sends it as if nothing had happened.
// If anything here fails, the message goes out as typed; chat must never stop working.
var DLModOldeChat = (function () {
  function submit() {
    var entry = $("#ChatInput");
    try {
      var typed = entry.text;
      var olde = OldeSpeech.translate(typed);
      if (olde && olde !== typed) entry.text = olde;
    } catch (error) {
      $.Msg("Olde chat: " + error);
    }
    $.DispatchEvent("CitadelChatInputSubmitted", entry);
  }

  return { submit: submit };
})();
