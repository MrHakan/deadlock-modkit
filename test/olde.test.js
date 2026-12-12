"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { translate, MAX_CHARS } = require("../src/olde");

test("the shooter-game table comes out word for word", () => {
  const table = {
    "Revive me": "Restore me to life",
    "Get my card": "Retrieve my fallen token",
    "He's camping": "The coward doth hide",
    "Nice shot": "A most splendid strike",
    "I missed": "Alas, my shot hath failed",
    "Let's rotate": "Let us relocate",
    "I'm dead": "My life hath departed",
    "I'm healing": "I shall mend my wounds",
    "He's low": "His strength doth wane",
    "Get loot": "Gather thy spoils",
    "Kill the bastard": "Send the knave unto the grave",
  };
  for (const [plain, olde] of Object.entries(table)) {
    assert.equal(translate(plain), olde, plain);
    assert.equal(translate(plain.toLowerCase()), olde, plain.toLowerCase());
  }
  assert.equal(translate("hes camping"), "The coward doth hide", "chat spelling without apostrophes");
  assert.equal(translate("He’s low"), "His strength doth wane", "curly apostrophes");
});

test("chat shorthand, thou and thee, and sentences inside a message", () => {
  assert.equal(translate("gg wp"), "'Twas a fine contest, and nobly fought");
  assert.equal(translate("u r a noob"), "Thou art a green squire");
  assert.equal(translate("are you stupid?"), "Art thou witless?");
  assert.equal(translate("can you help me pls"), "Canst thou come to mine aid, I prithee");
  assert.equal(translate("dont push mid, its not safe"), "Do not advance mid, 'tis not safe");
  assert.equal(translate("haze is low, kill her"), "Haze's strength doth wane, send the knave unto the grave");
  assert.equal(translate("i think the enemy has the urn"), "Methinks the foe hath the sacred urn");
  assert.equal(translate("my ult is ready, lets fight"), "Mine ultimate sorcery is ready, let us do battle");
  assert.equal(translate("ok. you go. i follow"), "Very well. Thou go. I follow");
  assert.equal(translate("thank you"), "I thank thee");
  assert.equal(translate("i need help at mid"), "I require aid at mid");
});

test("interjections are set off by commas", () => {
  assert.equal(translate("hi guys glhf"), "Good morrow, good fellows, good fortune and merriment to all");
  assert.equal(translate("sorry mb"), "I beg thy pardon, the fault is mine");
  assert.equal(translate("thx bro"), "I thank thee, good sir");
  assert.equal(translate("u r a noob lol"), "Thou art a green squire, ha, most amusing");
  assert.equal(translate("can you please help"), "Canst thou, I prithee, aid me");
  assert.equal(translate("ty gg"), "I thank thee, 'twas a fine contest", "'Twas starts small inside a sentence");
  assert.equal(translate("yes i will"), "Aye, I shall");
  // Punctuation the player typed is kept, and no second comma is added.
  assert.equal(translate("my bad, i think we can win"), "The fault is mine, methinks we can win");
  assert.equal(translate("ok. you go"), "Very well. Thou go");
  assert.equal(translate("gg"), "'Twas a fine contest");
});

test("someone missing has vanished, and wtf asks once", () => {
  assert.equal(translate("watch out, haze is missing"), "Beware, haze hath vanished");
  assert.equal(translate("hes missing"), "He hath vanished");
  assert.equal(translate("Haze is MIA"), "Haze hath vanished");
  assert.equal(translate("they are mia"), "They have vanished");
  assert.equal(translate("im missing my ult"), "I am missing mine ultimate sorcery", "missing as in lacking stays");
  assert.equal(translate("WTF IS THAT"), "WHAT DEVILRY IS THIS");
  assert.equal(translate("wtf was that lol"), "What devilry is this, ha, most amusing");
  assert.equal(translate("what the hell is this"), "What devilry is this");
});

test("a rule never rewrites what another rule wrote, and words inside words stay", () => {
  assert.equal(translate("help me"), "Come to mine aid");
  assert.equal(translate("omw to the mid boss"), "I make haste to the great beast of the middle road");
  assert.equal(translate("this ship is high"), "This ship is high", "'hi' inside 'ship' and 'high'");
  assert.equal(translate("5k souls"), "5k souls");
});

test("shouting stays shouting, '!' sends a message as typed, and the chat limit holds", () => {
  assert.equal(translate("NICE SHOT"), "A MOST SPLENDID STRIKE");
  assert.equal(translate("!gg"), "gg");
  assert.equal(translate("!!!"), "!!!");
  assert.equal(translate("?"), "?");
  assert.equal(translate(""), "");
  assert.equal(translate(null), "");
  assert.equal(translate("you ".repeat(400)).length, MAX_CHARS);
});

test("in the chat box, Enter rewrites the message and the game's own event sends it", () => {
  const source = ["olde.js", "olde_chat.js"]
    .map((file) => fs.readFileSync(path.join(__dirname, "..", "src", file), "utf8")).join("\n");

  function chatBox(text) {
    const entry = { text };
    const sent = [];
    const $ = (selector) => (selector === "#ChatInput" ? entry : null);
    $.DispatchEvent = (name, panel) => sent.push({ name, panel, text: panel.text });
    $.Msg = () => {};
    const context = vm.createContext({ $ });
    vm.runInContext(source + "\nthis.DLModOldeChat = DLModOldeChat; this.OldeSpeech = OldeSpeech;", context);
    return { entry, sent, context };
  }

  const chat = chatBox("nice shot");
  chat.context.DLModOldeChat.submit();
  assert.deepEqual(chat.sent, [{ name: "CitadelChatInputSubmitted", panel: chat.entry, text: "A most splendid strike" }]);

  // A broken translation still sends the message as typed.
  const broken = chatBox("nice shot");
  broken.context.OldeSpeech.translate = () => { throw new Error("broken"); };
  broken.context.DLModOldeChat.submit();
  assert.deepEqual(broken.sent.map((event) => event.text), ["nice shot"]);
});
