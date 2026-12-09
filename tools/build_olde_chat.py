"""Build the Olde chat mod: Deadlock's chat box rewrites what you type in Victorian English.

"nice shot" goes out as "A most splendid strike", "he's camping" as "The coward doth hide".
The mod replaces the stock chat layout (panorama/layout/chat.vxml_c) with one that runs
src/olde.js on the message when Enter is pressed, then sends it through the game's own event.
"""

import argparse
from pathlib import Path
import sys
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "third_party"))
sys.path.insert(0, str(ROOT))
from panorama import compile_text
from tools.build import pack_vpk

STOCK_CHAT = "panorama/layout/chat.vxml_c"
SCRIPT_SOURCE = "panorama/scripts/dlmod_olde_chat.vts"
SCRIPT = f"s2r://{SCRIPT_SOURCE}"
STOCK_SUBMIT = "CitadelChatInputSubmitted();"
# When the script did not load, Enter still sends the message as typed.
SUBMIT = ("if (typeof DLModOldeChat === 'object') DLModOldeChat.submit(); "
          "else $.DispatchEvent('CitadelChatInputSubmitted', $('#ChatInput'));")


def patch_chat(stock):
    root = ET.fromstring(stock)
    chats = root.findall("CitadelChat")
    styles = root.findall("styles")
    scripts = root.findall("scripts")
    if root.tag != "root" or len(chats) != 1 or len(styles) != 1 or len(scripts) > 1:
        raise ValueError("Unexpected stock chat structure")
    entries = [panel for panel in chats[0].iter("TextEntry") if panel.get("id") == "ChatInput"]
    if len(entries) != 1:
        raise ValueError("Expected the stock chat layout with one ChatInput text entry")
    entry = entries[0]
    submit = (entry.get("oninputsubmit") or "").replace(" ", "")
    if submit.rstrip(";") != STOCK_SUBMIT.rstrip(";"):
        raise ValueError(f"The chat box sends messages with {entry.get('oninputsubmit')!r}, not "
                         f"{STOCK_SUBMIT!r}: the game changed how chat works, or the layout is already patched")
    if scripts:
        script_list = scripts[0]
    else:
        script_list = ET.Element("scripts")
        root.insert(list(root).index(styles[0]) + 1, script_list)
    ET.SubElement(script_list, "include", src=SCRIPT)
    entry.set("oninputsubmit", SUBMIT)
    return ET.tostring(root, encoding="unicode")


def build(stock, output):
    src = ROOT / "src"
    script = '"use strict";\n'
    for filename in ("olde.js", "olde_chat.js"):
        script += (src / filename).read_text(encoding="utf-8") + "\n"
    sources = [
        ("panorama/layout/chat.xml", patch_chat(stock)),
        (SCRIPT_SOURCE, script),
    ]
    vpk = pack_vpk(dict(compile_text(name, source) for name, source in sources))
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as staging:
        pending = Path(staging) / "mod.zip"
        with ZipFile(pending, "w") as archive:
            archive.writestr(ZipInfo("pak01_dir.vpk"), vpk, compress_type=ZIP_DEFLATED)
        pending.replace(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--chat-xml", type=Path, required=True,
                        help="Decompiled stock chat layout (game/citadel/pak01_dir/panorama/layout/chat.xml)")
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "deadlock-olde-chat.zip")
    args = parser.parse_args()
    try:
        build(args.chat_xml.read_text(encoding="utf-8-sig"), args.output)
    except (ET.ParseError, OSError, ValueError) as error:
        parser.exit(1, f"Build failed: {error}\n")
    print(f"{args.output} | experimental, not tested in Deadlock")


if __name__ == "__main__":
    main()
