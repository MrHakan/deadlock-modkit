"use strict";

// Olde chat: rewrites a chat message in the manner of a Victorian gentleman before it is sent.
// "nice shot" becomes "A most splendid strike", "he's camping" becomes "The coward doth hide".
// Plain rules, no network: the same message always comes out the same, and it runs in the game's
// Panorama script engine as well as in Node for the tests.
var OldeSpeech = (function () {
  var MAX_CHARS = 1024; // the chat box's maxchars

  // Chat shorthand spelled out first, so the rules below only see whole words.
  var SHORTHAND = [
    ["u", "you"], ["ur", "your"], ["r", "are"], ["y", "why"], ["pls", "please"], ["plz", "please"],
    ["im", "I'm"], ["ive", "I've"], ["ill", "I'll"], ["dont", "don't"], ["cant", "can't"], ["wont", "won't"],
    ["didnt", "didn't"], ["doesnt", "doesn't"], ["isnt", "isn't"], ["wasnt", "wasn't"], ["arent", "aren't"],
    ["thats", "that's"], ["whats", "what's"], ["hes", "he's"], ["shes", "she's"], ["theyre", "they're"],
    ["youre", "you're"], ["lets", "let's"], ["gonna", "going to"], ["wanna", "want to"], ["gotta", "have to"],
    ["cuz", "because"], ["cos", "because"], ["coz", "because"], ["tho", "though"], ["rn", "right now"],
    ["ppl", "people"],
    ["its (not|a|an|so|ok|okay|fine|over|time|all|just|too|very|the|my|your|our|their|his|her|gonna|going)", "it's $1"], ["bc", "because"], ["msg", "message"], ["sec", "moment"], ["min", "minute"],
  ];

  // Whole messages and set phrases, longest first within each group. The left side is a regular
  // expression matched as whole words, case ignored; "$1" and so on refer to its groups.
  var PHRASES = [
    // The original table.
    ["revive me", "Restore me to life"],
    ["(?:res|rez) me", "Restore me to life"],
    ["get my card", "Retrieve my fallen token"],
    ["(?:he|she)(?:'s| is) camping", "The coward doth hide"],
    ["(?:they're|they are) camping", "The cowards do hide"],
    ["nice shot", "A most splendid strike"],
    ["i missed", "Alas, my shot hath failed"],
    ["let's rotate", "Let us relocate"],
    ["rotate", "relocate"],
    ["i'm dead", "My life hath departed"],
    ["i died", "My life hath departed"],
    ["i'm healing", "I shall mend my wounds"],
    ["he(?:'s| is) low", "His strength doth wane"],
    ["she(?:'s| is) low", "Her strength doth wane"],
    ["(?:they're|they are) low", "Their strength doth wane"],
    ["i'm low", "My strength doth wane"],
    ["(?:my )?(?:hp|health) is low", "My strength doth wane"],
    ["(?!(?:it|this|that|mana|ammo|stamina|everything|everyone)\\b)([a-z]+)(?:'s| is) low", "$1's strength doth wane"],
    ["get (?:the |your )?loot", "Gather thy spoils"],
    ["kill the bastard", "Send the knave unto the grave"],
    ["kill (?:him|her|them)", "Send the knave unto the grave"],

    // Greetings, manners and the end of a match.
    ["good game,? well played", "'Twas a fine contest, and nobly fought"],
    ["gg ?wp", "'Twas a fine contest, and nobly fought"],
    ["gg ?ez", "'Twas child's play, I say"],
    ["gg", "'Twas a fine contest"],
    ["good game", "'Twas a fine contest"],
    ["wp", "Nobly fought"],
    ["well played", "Nobly fought"],
    ["gl ?hf", "Good fortune and merriment to all"],
    ["good luck,? have fun", "Good fortune and merriment to all"],
    ["glhf", "Good fortune and merriment to all"],
    ["ez", "'Twas child's play"],
    ["hello there", "Good morrow to thee"],
    ["hello", "Good morrow"],
    ["hi", "Good morrow"],
    ["hey", "Good morrow"],
    ["yo", "Hark"],
    ["good night", "I bid thee good night"],
    ["bye", "Farewell"],
    ["see you", "Until we meet again"],
    ["thank you", "I thank thee"],
    ["thanks", "I thank thee"],
    ["thx", "I thank thee"],
    ["ty", "I thank thee"],
    ["you're welcome", "Thou art most welcome"],
    ["yw", "Thou art most welcome"],
    ["np", "'Twas no trouble"],
    ["no problem", "'Twas no trouble"],
    ["sorry", "I beg thy pardon"],
    ["sry", "I beg thy pardon"],
    ["mb", "The fault is mine"],
    ["my bad", "The fault is mine"],
    ["please", "I prithee"],
    ["okay", "Very well"],
    ["ok", "Very well"],
    ["k", "Very well"],
    ["kk", "Very well"],
    ["sure", "Certainly"],
    ["yeah", "Aye"],
    ["yea", "Aye"],
    ["yep", "Aye"],
    ["yes", "Aye"],
    ["nope", "Nay"],
    ["nah", "Nay"],
    ["lol", "ha, most amusing"],
    ["lmao", "ha, most amusing"],
    ["haha+", "ha, most amusing"],
    ["xd", "ha, most amusing"],
    ["omg", "Good heavens"],
    ["oh my god", "Good heavens"],
    ["wtf", "What devilry is this"],
    ["what the (?:fuck|hell|heck)", "What devilry is this"],
    ["idk", "I know not"],
    ["i don't know", "I know not"],
    ["i dunno", "I know not"],
    ["nvm", "Pay it no mind"],
    ["never mind", "Pay it no mind"],
    ["brb", "I shall return anon"],
    ["afk", "away from mine post"],
    ["omw", "I make haste"],
    ["on my way", "I make haste"],
    ["coming", "I come"],
    ["rip", "May they rest in peace"],
    ["i'm lagging", "The aether doth falter beneath me"],
    ["lag", "the faltering aether"],
    ["ns", "A most splendid strike"],

    // Calls in a match.
    ["help me", "Come to mine aid"],
    ["i need help", "I require aid"],
    ["need help", "require aid"],
    ["help", "Aid me"],
    ["watch out", "Beware"],
    ["be careful", "Have a care"],
    ["careful", "Have a care"],
    ["behind you", "Behind thee"],
    ["retreat", "Fall back"],
    ["run", "Flee"],
    ["wait", "Hold"],
    ["stop", "Cease"],
    ["come here", "Come hither"],
    ["go away", "Begone"],
    ["over there", "yonder"],
    ["let's go", "Onward"],
    ["let's push", "Let us advance upon them"],
    ["push", "advance"],
    ["let's fight", "Let us do battle"],
    ["group up", "Let us gather our company"],
    ["(?:he's|she's|they're) missing", "They have vanished"],
    ["missing", "vanished"],
    ["mia", "vanished"],
    ["gank", "ambush"],
    ["ganking", "lying in ambush"],
    ["ult", "ultimate sorcery"],
    ["ulti", "ultimate sorcery"],
    ["ultimate", "ultimate sorcery"],
    ["ability", "sorcery"],
    ["abilities", "sorceries"],
    ["(?:the )?mid ?boss", "the great beast of the middle road"],
    ["(?:the )?urn", "the sacred urn"],
    ["shop", "merchant"],
    ["buy", "procure"],
    ["items", "wares"],
    ["gold", "coin"],
    ["money", "coin"],
    ["loot", "spoils"],
    ["heal", "mend"],
    ["healing", "mending"],
    ["camping", "hiding like a coward"],
    ["camper", "coward"],
    ["enemy", "foe"],
    ["enemies", "foes"],
    ["kill", "slay"],
    ["killed", "slew"],
    ["die", "perish"],
    ["died", "perished"],
    ["dead", "slain"],
    ["guys", "good fellows"],
    ["team", "company"],
    ["bro", "good sir"],
    ["dude", "good sir"],
    ["mate", "good fellow"],

    // Insults, made fit for polite company.
    ["noob", "green squire"],
    ["noobs", "green squires"],
    ["n00b", "green squire"],
    ["idiot", "dullard"],
    ["idiots", "dullards"],
    ["stupid", "witless"],
    ["dumb", "witless"],
    ["trash", "rubbish"],
    ["bastard", "knave"],
    ["bastards", "knaves"],
    ["asshole", "scoundrel"],
    ["jerk", "cad"],
    ["shit", "dung"],
    ["fucking", "confounded"],
    ["fuckin", "confounded"],
    ["fuck", "confound it"],
    ["damn", "blast"],
    ["hell", "perdition"],
    ["sucks", "is most dreadful"],
    ["cool", "splendid"],
    ["nice", "splendid"],
    ["awesome", "most splendid"],
    ["amazing", "most splendid"],
    ["great", "most splendid"],
    ["very", "most"],
    ["really", "truly"],
    ["maybe", "perchance"],
    ["perhaps", "perchance"],
    ["i think", "methinks"],
    ["i want", "I desire"],
    ["want", "desire"],
    ["before", "ere"],
    ["often", "oft"],
    ["between", "betwixt"],
    ["nothing", "naught"],
    ["anything", "aught"],
    ["until", "till"],
    ["right now", "at once"],
    ["now", "at once"],
    ["fast", "posthaste"],
    ["quick", "posthaste"],
    ["hurry", "make haste"],
    ["people", "folk"],
  ];

  // Grammar: contractions and the old verb forms.
  var GRAMMAR = [
    ["let's", "let us"],
    ["it's", "'tis"],
    ["it is", "'tis"],
    ["it was", "'twas"],
    ["i'll", "I shall"],
    ["i will", "I shall"],
    ["we'll", "we shall"],
    ["we will", "we shall"],
    ["i'm going to", "I shall"],
    ["we're going to", "we shall"],
    ["going to", "shall"],
    ["i'm", "I am"],
    ["i'd", "I would"],
    ["i've", "I have"],
    ["we're", "we are"],
    ["they're", "they are"],
    ["he's", "he is"],
    ["she's", "she is"],
    ["that's", "that is"],
    ["what's", "what is"],
    ["there's", "there is"],
    ["don't", "do not"],
    ["doesn't", "doth not"],
    ["didn't", "did not"],
    ["can't", "cannot"],
    ["won't", "shall not"],
    ["isn't", "is not"],
    ["aren't", "are not"],
    ["wasn't", "was not"],
    ["shouldn't", "should not"],
    ["wouldn't", "would not"],
    ["couldn't", "could not"],
    ["haven't", "have not"],
    ["hasn't", "hath not"],
    ["(he|she|it|who|that) has", "$1 hath"],
    ["(he|she|it|who|that) does", "$1 doth"],
    ["does", "doth"],
    ["has", "hath"],
    ["says", "saith"],
  ];

  // You and your: "thou" before a verb or at the start, "thee" after one.
  var THOU = [
    ["are you", "art thou"],
    ["were you", "wert thou"],
    ["have you", "hast thou"],
    ["do you", "dost thou"],
    ["did you", "didst thou"],
    ["can you", "canst thou"],
    ["will you", "wilt thou"],
    ["would you", "wouldst thou"],
    ["should you", "shouldst thou"],
    ["could you", "couldst thou"],
    ["you're", "thou art"],
    ["you are", "thou art"],
    ["you were", "thou wert"],
    ["you've", "thou hast"],
    ["you have", "thou hast"],
    ["you do", "thou dost"],
    ["you did", "thou didst"],
    ["you can", "thou canst"],
    ["you'll", "thou wilt"],
    ["you will", "thou wilt"],
    ["you would", "thou wouldst"],
    ["you should", "thou shouldst"],
    ["you could", "thou couldst"],
    ["you need", "thou needest"],
    ["you know", "thou knowest"],
    ["(if|when|and|but|unless|because|while|as|so) you", "$1 thou"],
    ["you", "thee"],
    ["yourself", "thyself"],
    ["yours", "thine"],
    ["your", "thy"],
    ["ya", "thee"],
  ];

  var APOSTROPHES = /[‘’ʼ`]/g;

  function compile(rules) {
    return rules.map(function (rule) {
      // Whole words: not inside a longer word, and an apostrophe counts as part of a word.
      return {
        pattern: new RegExp("(^|[^A-Za-z0-9'])(" + rule[0] + ")(?=$|[^A-Za-z0-9'])", "gi"),
        replacement: rule[1],
      };
    });
  }

  var shorthand = compile(SHORTHAND.map(function (rule) {
    return [rule[0].replace(/ /g, " +"), rule[1]];
  }));
  var phrases = compile(PHRASES);
  var grammar = compile(GRAMMAR);
  var thou = compile(THOU);

  // Keeps the case of the replaced word: "Nice" gives "Splendid", "NICE" gives "SPLENDID".
  function matchCase(original, replacement) {
    var letters = original.replace(/[^A-Za-z]/g, "");
    if (letters.length > 1 && letters === letters.toUpperCase()) return replacement.toUpperCase();
    if (/^[A-Z]/.test(letters) && /^[a-z]/.test(replacement)) {
      return replacement.charAt(0).toUpperCase() + replacement.slice(1);
    }
    return replacement;
  }

  // Each piece of the text is rewritten once: text a rule produced is not looked at by a later
  // rule of the same pass, so "help me" does not first become "Come to mine aid" and then
  // "Come to mine Aid me".
  function applyRules(text, rules) {
    var pieces = [{ text: text, done: false }];
    rules.forEach(function (rule) {
      var next = [];
      pieces.forEach(function (piece) {
        if (piece.done) { next.push(piece); return; }
        var last = 0;
        piece.text.replace(rule.pattern, function () {
          var match = arguments[0];
          var before = arguments[1];
          var found = arguments[2];
          var offset = arguments[arguments.length - 2];
          var groups = Array.prototype.slice.call(arguments, 3, arguments.length - 2);
          var start = offset + before.length;
          var replacement = rule.replacement.replace(/\$(\d)/g, function (whole, index) {
            return groups[index - 1] === undefined ? "" : groups[index - 1];
          });
          if (start > last) next.push({ text: piece.text.slice(last, start), done: false });
          // Phrases are written as whole messages, "Come to mine aid"; inside a sentence they
          // start small, and the capital comes back from the word they replace or from the
          // sentence start. "I" stays a capital.
          if (/^[A-Z][a-z']/.test(replacement) && !/^I\b/.test(replacement)) {
            replacement = replacement.charAt(0).toLowerCase() + replacement.slice(1);
          }
          next.push({ text: matchCase(found, replacement), done: true });
          last = offset + match.length;
          return match;
        });
        if (last < piece.text.length) next.push({ text: piece.text.slice(last), done: false });
      });
      pieces = next;
    });
    return pieces.map(function (piece) { return piece.text; }).join("");
  }

  function translate(message) {
    if (typeof message !== "string") return "";
    var text = message.replace(APOSTROPHES, "'");
    if (!/[A-Za-z]/.test(text)) return message;
    // "!" in front sends the message as typed; "!!" or "!?" are just punctuation.
    if (/^![^!?]/.test(text)) return message.slice(1);

    var shouting = text.replace(/[^A-Za-z]/g, "").length > 3 && text === text.toUpperCase();
    if (shouting) text = text.toLowerCase();

    text = applyRules(text, shorthand);
    text = applyRules(text, phrases);
    text = applyRules(text, grammar);
    text = applyRules(text, thou);
    // A sentence that starts with "you" and goes on takes "thou": "you go first", "thou go first".
    text = text.replace(/(^\s*|[.!?]\s+)(thee)(?=\s+[A-Za-z])/gi, function (all, before, word) {
      return before + matchCase(word, "thou");
    });
    // "my" and "thy" turn into "mine" and "thine" before a vowel: "mine own", "thine ultimate".
    text = text.replace(/(^|[^A-Za-z0-9'])(my|thy)(\s+)(?=[aeiou])/gi, function (all, before, word, space) {
      return before + matchCase(word, word.toLowerCase() === "my" ? "mine" : "thine") + space;
    });
    text = text.replace(/(^|[^A-Za-z0-9'])i(?=$|[^A-Za-z0-9'])/g, "$1I");
    text = text.replace(/(^\s*['"(]*)([a-z])/, function (all, before, letter) {
      return before + letter.toUpperCase();
    });
    // Sentences after a full stop, question or exclamation mark start with a capital too.
    text = text.replace(/([.!?]\s+)([a-z])/g, function (all, before, letter) {
      return before + letter.toUpperCase();
    });
    if (shouting) text = text.toUpperCase();
    return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
  }

  return { translate: translate, MAX_CHARS: MAX_CHARS };
})();

if (typeof module !== "undefined") module.exports = OldeSpeech;
