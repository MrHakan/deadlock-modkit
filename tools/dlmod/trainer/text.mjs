// Everything the page says itself, in English and Turkish. Item and ability texts come from the
// game's own translations in data.json.

let lang = 0;
export const setLanguage = l => { lang = l === "tr" ? 1 : 0; };
export const language = () => (lang ? "tr" : "en");
export const pick = pair => (Array.isArray(pair) ? pair[lang] || pair[0] : pair) || "";
export const t = (key, ...args) => {
  const row = TEXT[key];
  if (!row) return key;
  return row[lang].replace(/\{(\d)\}/g, (_, i) => args[i]);
};
export const num = (v, digits) => {
  const d = digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
  return Number(v.toFixed(d)).toLocaleString(lang ? "tr-TR" : "en-US", { maximumFractionDigits: d });
};
export const secs = v => (v >= 900 ? "∞" : num(v, 2) + (lang ? " sn" : " s"));

// stat: [English, Turkish, unit]; % values are fractions in the simulation.
export const STATS = {
  hp: ["Max health", "Maks. sağlık"], hpPct: ["Max health", "Maks. sağlık", "%"], baseHpPct: ["Base health", "Temel sağlık", "%"], regen: ["Health regen", "Sağlık yenilenmesi", "/s"], oocRegen: ["Out-of-combat regen", "Savaş dışı yenilenme", "/s"],
  sp: ["Spirit power", "Büyü gücü"], spPct: ["Spirit power", "Büyü gücü", "%"], wp: ["Weapon damage", "Silah hasarı", "%"], fr: ["Fire rate", "Atış hızı", "%"], frSlow: ["Fire rate slow", "Atış hızı yavaşlatma", "%"],
  clip: ["Ammo", "Cephane"], clipPct: ["Ammo", "Cephane", "%"], reload: ["Reload time", "Şarjör süresi", "s"], bullet: ["Bullet damage", "Mermi hasarı"], dps: ["Weapon DPS", "Silah DPS"], flat: ["Damage per bullet", "Mermi başına hasar"],
  light: ["Light melee", "Hafif yakın dövüş"], heavy: ["Heavy melee", "Ağır yakın dövüş"], melee: ["Melee damage", "Yakın dövüş hasarı", "%"], meleeRange: ["Melee distance", "Yakın dövüş mesafesi", "%"],
  bres: ["Bullet resist", "Mermi direnci", "%"], sres: ["Spirit resist", "Büyü direnci", "%"], mres: ["Melee resist", "Yakın dövüş direnci", "%"],
  bshred: ["Bullet resist lost", "Kaybedilen mermi direnci", "%"], sshred: ["Spirit resist lost", "Kaybedilen büyü direnci", "%"], mshred: ["Melee resist lost", "Kaybedilen yakın dövüş direnci", "%"],
  blife: ["Bullet lifesteal", "Mermi can çalması", "%"], slife: ["Spirit lifesteal", "Büyü can çalması", "%"], healOut: ["Healing you give", "Verdiğin iyileştirme", "%"], healIn: ["Healing received", "Alınan iyileştirme", "%"], regenIn: ["Regen received", "Alınan yenilenme", "%"],
  cdr: ["Cooldown reduction", "Dolum süresi azaltma", "%"], icdr: ["Item cooldown reduction", "Eşya dolum süresi azaltma", "%"], ultCdr: ["Ultimate cooldown reduction", "Ulti dolum süresi azaltma", "%"], chargeCdr: ["Faster charges", "Daha hızlı şarj", "%"], charges: ["Ability charges", "Yetenek şarjı"],
  range: ["Ability range", "Yetenek menzili", "%"], radius: ["Effect radius", "Etki alanı", "%"], dur: ["Ability duration", "Yetenek süresi", "%"], speed: ["Move speed", "Hareket hızı", "m/s"], speedPct: ["Move speed", "Hareket hızı", "%"], sprint: ["Sprint speed", "Koşu hızı", "m/s"],
  stamina: ["Stamina", "Dayanıklılık"], staminaRegen: ["Stamina regen", "Dayanıklılık yenilenmesi", "%"], tenacity: ["Debuff resist", "Zayıflatma direnci", "%"], slowRes: ["Slow resist", "Yavaşlatma direnci", "%"], slow: ["Movement slow", "Hareket yavaşlatma", "%"], dashSlow: ["Shorter dash", "Kısalan atılma", "%"],
  dmgOut: ["Damage dealt", "Verilen hasar", "%"], spiritOut: ["Spirit damage dealt", "Verilen büyü hasarı", "%"], taken: ["Damage taken", "Alınan hasar", "%"], bulletTaken: ["Bullet damage taken", "Alınan mermi hasarı", "%"], takenCut: ["Damage taken cut", "Azaltılan hasar", "%"],
  evasion: ["Bullet evasion", "Mermiden kaçınma", "%"], falloff: ["Falloff range", "Hasar düşüş mesafesi", "%"], bulletSpeed: ["Bullet velocity", "Mermi hızı", "%"], critResist: ["Headshot damage taken", "Alınan kafadan vuruş hasarı", "%"], npcWp: ["Weapon damage vs NPCs", "NPC'lere silah hasarı", "%"], parryCd: ["Parry cooldown", "Savuşturma dolumu", "s"],
};
export const statName = k => pick(STATS[k] || [k, k]);
export const statValue = (k, v, sign = false) => {
  const unit = STATS[k]?.[2], s = sign && v > 0 ? "+" : "";
  if (unit === "%") return s + num(v * 100, 1) + "%";
  return s + num(v) + (unit === "s" ? (lang ? " sn" : " s") : unit === "/s" ? (lang ? "/sn" : "/s") : unit ? " " + (lang ? unit.replace("/s", "/sn") : unit) : "");
};

// What a state means: its name, what the unit under it cannot do or gains, and what others see.
export const STATES = {
  stun: [["Stunned", "Sersem"], ["cannot move, shoot, use abilities or items", "hareket edemez, ateş edemez, yetenek ve eşya kullanamaz"]],
  sleep: [["Asleep", "Uyuyor"], ["cannot act; wakes shortly after being hurt", "hiçbir şey yapamaz; hasar alınca kısa sürede uyanır"]],
  petrify: [["Petrified", "Taşlaşmış"], ["cannot act", "hiçbir şey yapamaz"]], freeze: [["Frozen", "Donmuş"], ["cannot act", "hiçbir şey yapamaz"]],
  lift: [["Lifted", "Havaya kaldırılmış"], ["cannot act while in the air", "havadayken hiçbir şey yapamaz"]], fear: [["Feared", "Korkmuş"], ["cannot shoot or use abilities and items", "ateş edemez, yetenek ve eşya kullanamaz"]],
  silence: [["Silenced", "Susturulmuş"], ["cannot use abilities; items and the gun still work", "yetenek kullanamaz; eşyalar ve silah çalışır"]],
  curse: [["Cursed", "Lanetli"], ["interrupted, silenced, disarmed and cannot use items", "yarıda kesilir, susturulur, silahsız kalır ve eşya kullanamaz"]],
  disarm: [["Disarmed", "Silahsız"], ["cannot shoot; melee and abilities still work", "ateş edemez; yakın dövüş ve yetenekler çalışır"]],
  immobilize: [["Immobilized", "Hareketsiz"], ["cannot move or dash", "hareket edemez, atılamaz"]],
  movesilence: [["Movement silenced", "Hareket susturması"], ["cannot use movement abilities and items", "hareket yetenekleri ve eşyaları kullanılamaz"]],
  nostamina: [["No stamina", "Dayanıklılık kilitli"], ["cannot dash and does not regain stamina", "atılamaz, dayanıklılık yenilenmez"]],
  noheal: [["No healing", "İyileşme yok"], ["cannot be healed", "iyileştirilemez"]],
  unstoppable: [["Unstoppable", "Durdurulamaz"], ["stuns, silences, sleeps and roots are held off; damage still hurts", "sersemletme, susturma, uyku ve sabitleme işlemez; hasar yine işler"]],
  invulnerable: [["Invulnerable", "Hasar almaz"], ["takes no damage or debuffs", "hasar ve zayıflatma almaz"]], untargetable: [["Untargetable", "Hedef alınamaz"], ["nobody can shoot or target them", "kimse ateş edemez, hedef alamaz"]],
  void: [["In the void", "Boşlukta"], ["cannot be hurt or targeted, and cannot act", "hasar almaz ve hedef alınamaz ama kendisi de bir şey yapamaz"]],
  stealth: [["Stealthed", "Görünmez"], ["the other team does not see them; attacking or casting ends it, damage reveals them briefly", "karşı takım göremez; saldırmak ya da yetenek kullanmak bitirir, hasar almak kısa süre açığa çıkarır"]],
  bulletproof: [["Bullet immune", "Mermi işlemez"], ["bullets do nothing; spirit and melee damage still hurt", "mermiler işlemez; büyü ve yakın dövüş hasarı işler"]],
  deathproof: [["Cannot die", "Ölemez"], ["health stays above zero", "sağlığı sıfırın altına inmez"]], airborne: [["In the air", "Havada"], ["", ""]], busy: [["Busy", "Meşgul"], ["casting", "yetenek kullanıyor"]],
};

export const TEXT = {
  side_me: ["You", "Sana"], side_ally: ["Teammate", "Takıma"], side_enemy: ["Enemy", "Düşmana"], side_sees: ["What they see", "Düşman ne görür"], chooseItem: ["Choose an item", "Eşya seç"], keep: ["Add to build", "Build'e ekle"], details: ["Details", "Detaylar"], moreLines: ["{0} more", "{0} satır daha"],
  more: ["More", "Diğer"], sound: ["Sound", "Ses"], wakeSound: ["Click for sound", "Ses için tıkla"], mute: ["Sound on or off", "Sesi aç/kapat"], back: ["Back", "Geri"], autoScene: ["Let the item pick the scene", "Sahneyi eşya seçsin"], onField: ["Who is here", "Sahnedekiler"], ordersMe: ["What you do", "Ne yapıyorsun"], once: ["Once", "Bir kez"], always: ["Keep doing", "Sürekli"], fine: ["Fine-tune", "İnce ayar"], eyes: ["See through their eyes", "Gözünden bak"],
  compareAbout: ["The same fight with and without the item", "Aynı dövüş, eşya varken ve yokken"], statsAbout: ["Every number and where it comes from", "Her değer ve nereden geldiği"], logAbout: ["What just happened, line by line", "Az önce ne oldu, satır satır"], rankAbout: ["Tries every item in this scene, one by one.", "Bu sahnede bütün eşyaları tek tek dener."], rankGo: ["Try them all", "Hepsini dene"],
  noClips: ["Some of your game's animations could not be read: {0}", "Oyunundaki bazı animasyonlar okunamadı: {0}"],
  lang: ["Language", "Dil"], keysTitle: ["Keys", "Tuşlar"], keyItems: ["Active items", "Aktif eşyalar"], lightM: ["Light melee", "Hafif yakın dövüş"], heavyM: ["Heavy melee", "Ağır yakın dövüş"], space: ["Space", "Boşluk"], shopFor: ["For {0}", "{0} için"], notFound: ["No item matches “{0}”.", "“{0}” ile eşleşen eşya yok."],
  newVersion: ["{0} is out", "{0} çıktı"], update: ["Update", "Güncelle"], updating: ["Updating…", "Güncelleniyor…"], updated: ["Updated to {0}. Close dlmod's window and open it again.", "{0} yüklendi. dlmod penceresini kapatıp yeniden aç."],
  title: ["Item Trainer", "Eşya Antrenmanı"], studio: ["Model Studio", "Model Stüdyosu"],
  scenario: ["Scene", "Sahne"], restart: ["Restart", "Baştan"], play: ["Play", "Oynat"], pause: ["Pause", "Duraklat"], speed: ["Speed", "Hız"], step: ["One step", "Bir adım"],
  me: ["You", "Sen"], ally: ["Teammate", "Takım arkadaşı"], enemy: ["Enemy", "Düşman"], addAlly: ["+ Teammate", "+ Takım arkadaşı"], addEnemy: ["+ Enemy", "+ Düşman"], remove: ["Remove", "Kaldır"],
  hero: ["Hero", "Karakter"], level: ["Level", "Seviye"], levelInfo: ["{0} souls · {1} boons · {2} ability points", "{0} ruh · {1} güçlenme · {2} yetenek puanı"], startHealth: ["Starting health", "Başlangıç sağlığı"], distance: ["Distance to you", "Sana uzaklığı"],
  abilities: ["Abilities", "Yetenekler"], tier: ["Ability upgrades", "Yetenek geliştirmeleri"], items: ["Items", "Eşyalar"], addItem: ["Add item", "Eşya ekle"], clearItems: ["Clear", "Temizle"], copyFrom: ["Copy the items of…", "Eşyalarını kopyala…"],
  orders: ["What they do", "Ne yapsın"], shoot: ["Shoot", "Ateş etsin"], headshots: ["Headshots", "Kafadan vuruş"], accuracy: ["Accuracy", "İsabet"], melee: ["Melee", "Yakın dövüş"], none: ["None", "Yok"], light: ["Light", "Hafif"], heavy: ["Heavy", "Ağır"],
  auto: ["auto", "oto"], autoItems: ["Use active items", "Aktif eşyaları kullansın"], parry: ["Parry", "Savuştur"], move: ["Movement", "Hareket"], hold: ["Stay", "Dursun"], approach: ["Come closer", "Yaklaşsın"], retreat: ["Back off", "Uzaklaşsın"], target: ["Target", "Hedef"], nearest: ["Nearest enemy", "En yakın düşman"],
  immortal: ["Enemies get back up", "Düşmanlar ölünce kalksın"], fire: ["Shoot", "Ateş"], dash: ["Dash-jump", "Atılıp zıpla"], control: ["You control {0}", "{0} sende"],
  view: ["Seen by", "Kimin gözünden"], arena: ["Back to the arena", "Arenaya dön"], through: ["Through {0}'s eyes", "{0} gözünden"], cannotSee: ["{0} cannot see: {1}", "{0} şunları göremiyor: {1}"], seesOutline: ["{0} only sees an outline of {1}", "{0}, {1} için yalnızca silüet görüyor"],
  tabItem: ["Item", "Eşya"], tabCompare: ["Compare", "Karşılaştır"], tabStats: ["Stats", "İstatistikler"], tabLog: ["Log", "Kayıt"],
  pickItem: ["Pick an item to see what it does to you, your team and your enemies.", "Bir eşya seç; sana, takımına ve düşmanlarına ne yaptığını gör."], sell: ["Take off", "Çıkar"], builds: ["Builds from", "Parçaları"], buildsInto: ["Builds into", "Dönüştüğü"],
  weapon: ["Weapon", "Silah"], vitality: ["Vitality", "Canlılık"], spirit: ["Spirit", "Büyü"], innate: ["Always", "Her zaman"], passive: ["Passive", "Pasif"], active: ["Active", "Aktif"], brawl: ["Street Brawl", "Sokak Kavgası"],
  changesYou: ["Your numbers on {0}, level {1}", "{0}, seviye {1} için değerlerin"], withInvestment: ["Includes the souls bonus of its shop section.", "Mağaza bölümünün ruh yatırımı bonusu dahildir."],
  nothingAlly: ["Nothing.", "Hiçbir şey yapmaz."], nothingEnemy: ["Nothing directly.", "Doğrudan bir şey yapmaz."],
  imbueOn: ["Imbued into", "Imbue edildiği yetenek:"], imbueLook: ["The imbued ability carries the item's icon on its button, and the item's icon pops up over the target when it works.", "Imbue edilen yeteneğin düğmesinde eşyanın simgesi durur; etki işlediğinde simge hedefin üstünde belirir."],
  chargedOnly: ["Only counts for abilities with charges, and {0} has none right now.", "Yalnızca şarjlı yeteneklerde sayılır; {0} şu an şarjlı bir yeteneğe sahip değil."],
  statePart: ["Not fully simulated", "Tam simüle edilmiyor"], stateStats: ["This item is newer than the trainer's rules: only its stats count.", "Bu eşya antrenmanın kurallarından daha yeni: yalnızca istatistikleri sayılıyor."], guess: ["Estimate", "Tahmin"],
  conditional: ["while its condition holds", "koşulu sürdükçe"], aura: ["while nearby", "yakındayken"], per: ["for {0}", "{0} boyunca"], upTo: ["stacks up to {0}×", "{0} katına kadar birikir"],
  fDamage: ["{0} {1} damage", "{0} {1} hasarı"], bulletKind: ["bullet", "mermi"], spiritKind: ["spirit", "büyü"], meleeKind: ["melee", "yakın dövüş"], pureKind: ["pure", "saf"], fTick: ["per tick", "vuruş başına"], fHit: ["each time", "her seferinde"],
  fDot: ["{0} damage per second", "saniyede {0} hasar"], fDotMax: ["{0}% of max health per second", "saniyede maks. sağlığın %{0} kadarı"], fDotCur: ["{0}% of current health per second", "saniyede mevcut sağlığın %{0} kadarı"], fHot: ["heals {0} per second", "saniyede {0} iyileştirir"], fHeal: ["heals {0}", "{0} iyileştirir"], fBarrier: ["{0} barrier", "{0} bariyer"],
  fAmp: ["takes {0} more damage from you", "senden {0} fazla hasar alır"], fLeech: ["heals you and your team for {0} of the spirit damage dealt to them", "ona verilen büyü hasarının {0} kadarı seni ve takımını iyileştirir"], fGrow: ["changes size to {0}×", "boyutu {0} katı olur"], fBullets: ["your bullets deal extra spirit damage", "mermilerin ek büyü hasarı verir"],
  fShotWp: ["your bullet deals {0} more weapon damage", "mermin {0} fazla silah hasarı verir"], fShotFlat: ["your bullet deals {0} extra damage", "mermin {0} ek hasar verir"], fShotExtra: ["your bullet deals {0} bonus weapon damage", "mermin {0} bonus silah hasarı verir"], fShotPierce: ["your bullet ignores bullet resist", "mermin mermi direncini yok sayar"], fShotRepeat: ["your shot fires twice", "atışın iki kez çıkar"], fShotTargets: ["your bullet also hits enemies nearby", "mermin yakındaki düşmanlara da isabet eder"],
  fSwing: ["your heavy melee deals {0} more", "ağır yakın dövüşün {0} fazla vurur"], fGuard: ["takes {0} off a hit", "gelen bir vuruşun {0} kadarını siler"], fDeflect: ["{0}% chance to deflect a bullet", "%{0} ihtimalle mermi seker"], fCooldown: ["ability cooldown shortened by {0}", "yetenek dolumu {0} kısalır"], fCharge: ["gives back an ability charge", "bir yetenek şarjı geri verir"], fCharges: ["+{0} charges on the imbued ability", "imbue edilen yeteneğe +{0} şarj"], fResist: ["blocks: {0}", "engeller: {0}"], fAbility: ["on one ability", "tek yetenekte"], fImbued: ["on the imbued ability", "imbue edilen yetenekte"],
  sIcon: ["The item's icon and its time left appear over the enemy's own health bar, so they know what hit them.", "Düşman kendi sağlık çubuğunun üstünde eşyanın simgesini ve kalan süresini görür; neyin isabet ettiğini bilir."], sDamage: ["They see the damage on their health bar and the item's icon.", "Sağlık çubuğunda hasarı ve eşyanın simgesini görür."], sArea: ["They see an area of {0} m on the ground.", "Yerde {0} m yarıçaplı bir alan görür."], sBeam: ["They see the beam or projectile coming.", "Gelen ışını ya da mermiyi görür."], sBarrier: ["They see the barrier around your health bar and must break it first.", "Sağlık çubuğunun etrafında bariyeri görür; önce onu kırması gerekir."], sGrow: ["They see you change size.", "Boyunun değiştiğini görür."], sStealth: ["They do not see you at all unless they are within {0} m; from there you are an outline.", "{0} m'den yakın değilse seni hiç görmez; o mesafede yalnızca silüetini görür."], sStealthFull: ["They do not see you at all, not even up close.", "Yakından bile seni hiç görmez."], sVoid: ["They see you, but cannot target or hurt you.", "Seni görür ama hedef alamaz, hasar veremez."], sOther: ["They see you: {0}.", "Seni şöyle görür: {0}."], sNothing: ["Nothing special. They only see it in your item list on the scoreboard.", "Özel bir şey görmez. Yalnızca skor tablosundaki eşya listende görür."], sLocks: ["On their screen: {0}.", "Kendi ekranında: {0}."],
  schematic: ["The arena draws effects schematically; these are not the game's own particle effects.", "Arenadaki efektler şematiktir; oyunun kendi parçacık efektleri değildir."],
  compareInfo: ["This scene played for {1} seconds with and without {0}.", "Bu sahne {0} varken ve yokken {1} saniye oynatıldı."], seconds: ["Seconds", "Saniye"], rank: ["Which item helps most here?", "Burada en çok hangi eşya işe yarar?"], stop: ["Stop", "Durdur"], ranking: ["Tried {0} of {1} items…", "{1} eşyadan {0} tanesi denendi…"], without: ["Without", "Yokken"], with: ["With", "Varken"], sortBy: ["Sort by", "Sırala"], maxCost: ["Up to", "En çok"], anyCost: ["Any price", "Her fiyat"],
  mDps: ["Damage per second", "Saniyedeki hasar"], mHeal: ["Healing per second", "Saniyedeki iyileştirme"], mTaken: ["Damage taken per second", "Saniyede alınan hasar"], mFoes: ["Enemies' damage per second", "Düşmanların saniyedeki hasarı"], mKill: ["First kill after", "İlk öldürme"], mDeath: ["You live for", "Hayatta kalma"], never: ["not in {0} s", "{0} sn'de yok"],
  statsOf: ["{0} right now", "{0} şu anda"], from: ["from", "kaynak"], hudEffects: ["On them now", "Üzerindeki etkiler"], totals: ["In this run", "Bu denemede"], dealt: ["Damage dealt", "Verilen hasar"], healed: ["Healing", "İyileştirme"], takenTotal: ["Damage taken", "Alınan hasar"], bySource: ["By source", "Kaynağa göre"],
  investment: ["Souls spent in this shop section", "Bu mağaza bölümüne harcanan ruh"], boons: ["Level (boons)", "Seviye (güçlenme)"],
  gun: ["Gun", "Silah"], drill: ["Drill", "Talim"], regenSrc: ["Regeneration", "Yenilenme"], bulletlifesteal: ["Bullet lifesteal", "Mermi can çalması"], spiritlifesteal: ["Spirit lifesteal", "Büyü can çalması"], dashjump: ["Dash-jump", "Atılıp zıplama"],
  lCast: ["{0} uses {1}", "{0} {1} kullandı"], lDamage: ["{0} hits {1}: {2}", "{0}, {1} hedefine vurdu: {2}"], lHeal: ["{0} heals {1}: {2}", "{0}, {1} için iyileştirme: {2}"], lKill: ["{0} kills {1}", "{0}, {1} öldürdü"], lEffect: ["{0} gets {1}", "{0}: {1}"], lBarrier: ["{0} gets a {1} barrier", "{0}: {1} bariyer"], lResist: ["{0} blocks {1}", "{0} engelledi: {1}"], lBlocked: ["{0} takes no damage", "{0} hasar almadı"], lReload: ["{0} reloads", "{0} şarjör değiştiriyor"], lParry: ["{0} parries {1}", "{0}, {1} saldırısını savuşturdu"], logAll: ["Everything", "Hepsi"], logItems: ["Items only", "Yalnızca eşyalar"], headshot: ["headshot", "kafadan"],
  why_passive: ["Passive ability", "Pasif yetenek"], why_stopped: ["Cannot act right now", "Şu an kullanamaz"], why_cooldown: ["On cooldown", "Dolmadı"], why_target: ["No target", "Hedef yok"], why_far: ["Too far away", "Çok uzak"], why_stamina: ["No stamina", "Dayanıklılık yok"], why_busy: ["Busy", "Meşgul"],
  shop: ["Shop", "Mağaza"], search: ["Search items", "Eşya ara"], close: ["Close", "Kapat"], modelsGame: ["Models: your game, with your mods", "Modeller: kendi oyunun, modlarınla"], modelsWeb: ["Models: online copies of the game's", "Modeller: oyununkilerin çevrimiçi kopyaları"], valuesGame: ["Values: your game, build {0} ({1} differ from the bundled ones)", "Değerler: kendi oyunun, sürüm {0} ({1} değer farklı)"], valuesData: ["Values: build {0}", "Değerler: sürüm {0}"], no3d: ["The 3D view needs an internet connection the first time (three.js). Everything else works.", "3D görünüm için internet gerekir (three.js). Diğer her şey çalışır."],
  keys: ["1–4 abilities · Q light melee · E heavy melee · F parry · Space dash-jump · WASD move · P pause", "1–4 yetenekler · Q hafif · E ağır yakın dövüş · F savuştur · Boşluk atıl · WASD hareket · P duraklat"], reset: ["Start over", "Her şeyi sıfırla"], dead: ["Dead", "Öldü"], hidden: ["hidden", "gizli"], cost: ["{0} souls", "{0} ruh"],
};
