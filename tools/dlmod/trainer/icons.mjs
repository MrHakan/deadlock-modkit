// The page's pictures: what the game has a drawing of comes from the game, actions are line icons.
// A picture never stands without its name, which is the button's aria-label and its hint.

// A drawing of several [class, path] has parts that trainer.css moves. Play and pause have the same corners in the same order, so that one turns into the other.
const LINES = {
  scene: "M4 10h16v9.5H4zM4 10 5 5.4l14.6-2.6.7 3.7zM9.3 4.7l1.9 3.8m3.5-4.8 1.9 3.8", play: "M8 5 13.5 8.5 13.5 15.5 8 19zM13.5 8.5 19 12 19 12 13.5 15.5z", pause: "M7 5.5 10 5.5 10 18.5 7 18.5zM14 5.5 17 5.5 17 18.5 14 18.5z",
  restart: "M5 12a7.3 7.3 0 1 0 2.3-5.3L5 8.8M5 4v4.8h4.8", share: [["half", "M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1 1"], ["half low", "M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"], ["drawn", "M5 12.8l4.7 4.7L19.2 7.5"]],
  sound: [["", "M4 9.5v5h3.5L12 19V5L7.5 9.5z"], ["echo", "M15.5 9a4.2 4.2 0 0 1 0 6"], ["echo far", "M18 6.5a7.8 7.8 0 0 1 0 11"], ["drawn", "M16 9.5l5 5m0-5-5 5"]],
  more: "M5 12h.01M12 12h.01M19 12h.01", close: "M6 6l12 12M18 6 6 18", back: "M14.5 5.5 8 12l6.5 6.5",
  eye: "M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z", remove: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.2 11v4.5M13.8 11v4.5",
  compare: "M12 4v16M7.5 20h9M5 7h14M5 7l-2.8 6.6a3 3 0 0 0 5.6 0zM19 7l-2.8 6.6a3 3 0 0 0 5.6 0z", stats: "M5 20v-8M12 20V4M19 20v-5.5", anims: "M14 3.2a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4zM5 11l3.5-3 4 .5 2.5 4h4M12.5 8.5 10 14l4 2.5-1 4.5M10 14l-1.5 3.5H4", log: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  best: "M8 4h8v5.5a4 4 0 0 1-8 0zM8 5.5H4.5A3.6 3.6 0 0 0 8.2 10M16 5.5h3.5a3.6 3.6 0 0 1-3.7 4.5M12 13.5v3.2M8 20h8M9.8 20a2.2 2.2 0 0 1 4.4 0", order: "M4 19.5h4.2v-4.3h4.2v-4.3h4.2V6.5H20",
  duel: "M4 4l12 12M12.5 18.5l6-6M16.5 16.5 20 20M20 4 8 16M5.5 12.5l6 6M7.5 16.5 4 20",
  counter: "M12 3l7.5 3v5.5c0 4.6-3.2 8-7.5 9.5-4.3-1.5-7.5-4.9-7.5-9.5V6zM9.5 9.5l5 5M14.5 9.5l-5 5",
  aim: "M12 2.5v6M12 15.5v6M2.5 12h6M15.5 12h6M12 12h.01", star: "M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z",
  swap: "M4 8.5h14M14.5 5 18 8.5 14.5 12M20 15.5H6M9.5 12 6 15.5 9.5 19",
  build: "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z", popular: "M4.5 19h15M5 15.5 3.5 7l5 3.5L12 5l3.5 5.5 5-3.5L19 15.5z",
  studio: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
};
const FULL = new Set(["play", "pause"]), BOLD = new Set(["more", "stats"]);
export const LINE_ICONS = Object.keys(LINES);
// The game's own drawings, on the same server as its item pictures.
export const ART = {
  shoot: "icons/hud/core/icon_damage_bullet.svg", light: "icons/icons/properties/melee_light.svg", heavy: "icons/icons/properties/melee.svg", parry: "icons/icons/properties/melee_parry.svg", dash: "icons/icons/properties/move_dash.svg", point: "icons/hud/ap_icon.svg",
  weapon: "images/shop/catalog/catalog_shop_tab_icon_weapon.webp", vitality: "images/shop/catalog/catalog_shop_tab_icon_vitality.webp", spirit: "images/shop/catalog/catalog_shop_tab_icon_spirit.webp",
};

export const drawing = name => [LINES[name]].flat(1).map(p => Array.isArray(p) ? p : ["", p]);
export function line(name) {
  if (!LINES[name]) throw new Error("no icon called " + name);
  return `<svg class="line${FULL.has(name) ? " full" : ""}${BOLD.has(name) ? " bold" : ""}" viewBox="0 0 24 24" aria-hidden="true">${drawing(name).map(([part, d]) => `<path${part && ` class="${part}" pathLength="1"`} d="${d}"/>`).join("")}</svg>`;
}
// iconButton is a button that shows a picture and is called by its name; more is what else it holds.
export const iconButton = (act, picture, name, attrs = "", more = "") => `<button class="icon" data-act="${act}" data-hint aria-label="${name}"${attrs && " " + attrs}>${LINES[picture] ? line(picture) : picture}${more}</button>`;
