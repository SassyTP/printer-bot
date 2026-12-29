// ============================================================================
// Printer Bot dock: more than one printer, and the rules that choose the printers of an event (3.0)
//
// With one printer nothing here is visible: the rows of printer 1 sit where they always did and one row offers "Add another printer".
// With more printers the Settings card shows a card for each printer. The card holds the printer's own settings. 3.2.0-beta.5: the rules that send events
// to the printers are one list below the cards (the rules section), each with its printer, read from the top, and its last row names the printer for
// everything that no rule takes (until then the rules were in the cards). 3.2.0-beta.6: the row Paper size is Default paper size. 3.2.0-beta.7: with Do not stop
// at first match on every rule an event matches prints, and the route check names the rules that add no print. Up to 100 printers and 300 rules work (the action says its limits in
// every status). With more than five extra printers the cards of printers 2 and up start collapsed to one line, and a card builds its content the first
// time it is opened.
//
// What the page shows is a working copy of printers 2 and up and of the routing (`working`). It can hold a rule that is not finished (a trigger still to be
// picked, a parameter without a name, a value that is missing). Such a rule is shown with a warning and is not sent. If the rule was saved before the edit,
// its last complete version (`good`) stays in force until the edit is complete, so a rule that is being changed does not stop working. A new rule is
// saved when it is complete, which is when a trigger is picked. Every edit is sent after a moment, like the other settings, and the action answers
// with a status. When the action's settings differ from what was sent and nothing is waiting, the page takes the action's settings.
//
// A status must not cost a rebuild of every card. Each card (and, from 3.2.0-beta.5, each rule) has a signature (the data it is made from), and it is made again only when its signature
// changed. A control of a card names its printer, rule and condition by number and reads the working copy when it is used, because the working copy
// is replaced by a new one whenever the action's settings are taken. The lists of printers (the printer for everything else, the printer to test on, the
// printer of each card, and from 3.2.0-beta.5 the printer of each rule) are filled in place when the printers change.
//
// This file is loaded before app.js, so nothing at the top level may call app.js. The functions below use its helpers (h, str, num, isObj, hasOwn, store, Send,
// pbStatus, pendingSettings) when they run. They only run after both files have loaded.
// ============================================================================

const rt$ = (id) => document.getElementById(id);

const RT_MODES = ['escpos', 'windows', 'png', 'vc500w'];
const RT_MODE_NAMES = { escpos: 'Thermal printer (ESC/POS)', windows: 'Windows printer driver', png: 'Preview only (no printer)', vc500w: 'Brother VC-500W sticker printer' };
const RT_MODE_SHORT = { escpos: 'Thermal', windows: 'Windows driver', png: 'Preview only', vc500w: 'VC-500W stickers' };
// 3.2.0: a Brother VC-500W sticker printer: its connection, the tape in it (0 = the width the printer reports), its quality and its cut. Only these exact values are kept; the action keeps
// the same ones (PbVc500w) and clears an address of another shape. 3.2.0-beta.8 (the audit of 19 October): the dock holds the address to the action's own rule (AddressShapeOk), so an
// address the action would clear is refused here at once, with a sentence in its row (it was only trimmed and held to no spaces, no scheme, no path, no user: the box went empty
// after the action's answer, with no word).
const RT_VC_CONNECTIONS = ['wifi', 'usb'];
const RT_VC_CONNECTION_NAMES = { wifi: 'Wi-Fi', usb: 'USB' };
const RT_VC_TAPES = [0, 50, 25, 19, 12, 9];
const RT_VC_TAPE_NAMES = { 0: 'Ask the printer', 50: '50 mm (CZ-1005)', 25: '25 mm (CZ-1004)', 19: '19 mm (CZ-1003)', 12: '12 mm (CZ-1002)', 9: '9 mm (CZ-1001)' };
const RtVcTapeOf = (value) => { const n = Math.round(num(value)); return RT_VC_TAPES.includes(n) ? n : 0; };
const RT_VC_QUALITIES = ['vivid', 'normal'];
const RT_VC_QUALITY_NAMES = { vivid: 'Vivid', normal: 'Normal' };
const RT_VC_CUTS = ['full', 'half', 'none', 'full-push'];
const RT_VC_CUT_NAMES = { full: 'Full', half: 'Half', none: 'None', 'full-push': 'Full, push out' };
// 3.2.1: the maximum length of a High Roller sticker in mm, as the action keeps it (PbVc500w.CleanMaxMm): 0 = none of its own, else a whole number from 25 to 420
const RT_VC_MAX_MIN = 25, RT_VC_MAX_MAX = 420;
const RtVcMaxOf = (value) => { const n = Math.round(num(value)); return !(n > 0) ? 0 : Math.min(RT_VC_MAX_MAX, Math.max(RT_VC_MAX_MIN, n)); };
// A host name of labels (letters, digits and hyphens, no hyphen at either end of a label, 63 at most, a dot at the end allowed); all four parts of an IPv4 address as the action
// writes it (no shorthand such as 192.168.1, no leading zeros, nothing above 255); an IPv6 address, in brackets or not, with a zone of digits after % (fe80::1%12). A number in hex
// (0x7f000001, 0x7f.1) is an IPv4 address of another form to the action, which it refuses, and so is it here.
const RT_VC_HOST = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.?$/;
const RtVcIpv4Ok = (a) => { const p = a.split('.'); return p.length === 4 && p.every(x => /^(0|[1-9][0-9]{0,2})$/.test(x) && Number(x) <= 255); };
function RtVcIpv6Ok(a) {
    let s = a.startsWith('[') && a.endsWith(']') ? a.slice(1, -1) : a;
    const zone = s.indexOf('%');
    if (zone >= 0) { if (!/^[0-9]+$/.test(s.slice(zone + 1))) return false; s = s.slice(0, zone); }
    const halves = s.split('::');
    if (halves.length > 2) return false;
    let groups = 0;
    for (let i = 0; i < halves.length; i++) {
        if (halves[i] === '') continue;
        const parts = halves[i].split(':');
        for (let j = 0; j < parts.length; j++) {
            const last = i === halves.length - 1 && j === parts.length - 1;
            if (last && parts[j].includes('.')) { if (!RtVcIpv4Ok(parts[j])) return false; groups += 2; }        // an IPv4 address at the end is two groups (::ffff:192.168.1.5)
            else if (/^[0-9A-Fa-f]{1,4}$/.test(parts[j])) groups += 1;
            else return false;
        }
    }
    return halves.length === 2 ? groups <= 7 : groups === 8;
}
function RtVcAddressOk(a) {
    if (!a || a.length > 253) return false;
    if (/^[0-9.]+$/.test(a)) return RtVcIpv4Ok(a);
    if (a.includes(':') || a.startsWith('[')) return RtVcIpv6Ok(a);
    if (/^(0x[0-9a-f]+|[0-9]+)(\.(0x[0-9a-f]+|[0-9]+)){0,3}$/i.test(a)) return false;
    return RT_VC_HOST.test(a);
}
const RtVcAddressClean = (value) => { const a = str(value, 253).trim(); return RtVcAddressOk(a) ? a : ''; };
// The sentence for an address the dock did not keep (the person typed something), '' otherwise
const RtVcAddressRefused = (raw, kept) => { const t = String(raw == null ? '' : raw).trim(); return kept === '' && t !== '' ? `"${t.slice(0, 60)}" is not a host name or an IP address, so it was not kept.` : ''; };
const RT_VC_ADDRESS_TEXT = "The printer's name or IP address on your network (a DHCP reservation keeps it the same). It must be on this PC's network: a private address, or one in the same subnet as this PC.";
const RT_VC_TAPE_TEXT = 'The cassette in the printer. Ask the printer reads it over Wi-Fi (over USB it is 50 mm).';
const RT_VC_QUALITY_TEXT = 'Vivid prints slower with the better colour. Normal is faster.';
const RT_VC_CUT_TEXT = 'Full cuts the sticker loose. Half cuts the sticker but not its backing, so the stickers stay on one strip. None does not cut. Full, push out also pushes the sticker out of the slot, for long stickers that stay in it.';
const RT_VC_MAX_TEXT = 'The longest a High Roller sticker can be, from 25 to 420 mm. A longer one is fitted to it: its pictures get smaller first, then its message is cut. Empty: High Roller: maximum length applies, up to 420 mm.';
const RT_DITHERS = ['floyd', 'atkinson', 'threshold'];
const RT_DITHER_NAMES = { floyd: 'Detailed', atkinson: 'Soft', threshold: 'Crisp (no shading)' };
const RT_PROFILES = ['bw', 'color'];
const RT_PROFILE_NAMES = { bw: 'Black and white', color: 'Color' };
// 3.0.0-beta.10: the layout of a page of Letter paper. Only these two exact texts are the layout. Any other value (a number, a list, other text, capitals, spaces, nothing) is the layout
// of every earlier version, scaled, in what the page shows and in what it sends.
const RT_LAYOUTS = ['scaled', 'message'];
const RT_LAYOUT_NAMES = { scaled: 'Scaled like 80 mm', message: 'Large message' };
const RtLayoutOf = (value) => RT_LAYOUTS.includes(value) ? value : 'scaled';
// 3.0.0: how a picture in a message is set in the space the large layout gives it. Only these three exact texts are a fit. Any other value (a number, a list, other text, capitals, spaces,
// nothing) shows as fit and is sent as fit, which is what the action does with it too (the default was fill until 3.0.1).
const RT_FITS = ['fill', 'fit', 'stretch'];
const RT_FIT_NAMES = { fill: 'Fill', fit: 'Fit', stretch: 'Stretch' };
const RtFitOf = (value) => RT_FITS.includes(value) ? value : 'fit';
const RT_CUTS = ['partial', 'full', 'none'];
const RT_CUT_NAMES = { partial: 'Partial', full: 'Full', none: 'None' };
const RT_DEFAULT_LIMITS = { printers: 100, rules: 300, conditions: 4, valueChars: 48 };
const RT_MAX_LIMITS = { printers: 100, rules: 300 };         // what this page is built and tested for. A larger number in a status is held to it
const RT_OPEN_CARDS = 5;         // up to this many extra printers the cards start open. With more they start collapsed
const RT_STATUS_ROWS = 5;        // up to this many printers the status card has a row for each. With more it has one summary row
const RT_NAMES_SHOWN = 10;       // the answer of the route check names this many printers and then says "and N more"
const RT_LAST_SHOWN = 5;         // the Last print row names this many printers and then says "and N more"
const RT_RULES_KEY = 'pbRulesOpen';
let rtRulesOpen = null;
const RT_CARDS_KEY = 'pbPrinterCards';       // browser storage: which cards the person opened or closed
const RT_TRIGGER_NAME = /^(\*|[A-Za-z0-9_]{1,48}\*?)$/;
const RT_FIELD_NAME = /^[A-Za-z0-9_.[\]-]{1,64}$/;

const RT_TRIGGERS = new Map(ROUTE_CATALOG.triggers.map(t => [t.id, t]));
const RT_FAMILIES = new Map(ROUTE_CATALOG.families.map(f => [f.id, f]));
const RT_OP_KIND = (() => {
    const kinds = Object.create(null);
    for (const kind of Object.keys(ROUTE_CATALOG.operators)) for (const pair of ROUTE_CATALOG.operators[kind]) kinds[pair[0]] = kind;
    return kinds;
})();
// The words of a test in the sentence under a rule (words only, so the sentence reads as a sentence). The list of tests of a condition has its own words, RtOpMenuText.
const RT_OP_NAME = (() => {
    const names = {};
    for (const kind of Object.keys(ROUTE_CATALOG.operators)) for (const pair of ROUTE_CATALOG.operators[kind]) names[pair[0]] = pair[1];
    return names;
})();
const RtOpMenuText = (pair) => pair.length > 2 ? pair[2] : pair[1];          // a number test shows its math symbol after the words in the list
const RtNeedsValue = (op) => !ROUTE_CATALOG.noValue.includes(op);
const RT_OTHER = '@other';       // the value of the entry "Other parameter..." in a list of parameters. No parameter name starts with @

let working = null;             // { extras: [printers 2 and up], routing: { routeAllElse, rules: [...] } } as the person sees it
let rtMoved = false;            // are the rows of printer 1 inside its card?
let rtFocusKey = '';            // the control to give the focus back to after a card is built again
let rtArmed = 0;                // the printer whose Remove button was pressed once
let rtArmedPrinter = '';       // a different printer can occupy its slot before the second click
let rtArmedAt = 0;              // ... and when (3.4.0-beta.1, RT_CONFIRM_MIN_MS)
let rtArmTimer = null;
let rtCheckPending = '', rtCheckTimer = null, rtCheckContext = '';
const rtCheckValues = Object.create(null);       // parameters can have names such as 'constructor'
const rtRecs = new Map();       // printer number -> { el, sig, content, built }: the card on the page, what it was made from, and whether its content is built
let rtOpenState = null;         // printer number -> true or false: the choices of the person, read from the browser storage at the first use
let rtDefaultOpen = null;       // are the cards open until the person says otherwise? Decided once, at the first cards of this page
let rtInfoList = null;          // the list of printers of the status that rtInfoMap was made from
let rtInfoMap = new Map();      // printer number -> the entry of the status
let rtElseSig = '', rtTestSig = '', rtCheckSig = '';       // what the lists were last filled from
let rtStatusOpen = false;       // is the list of printers that cannot print open in the status card?
let rtDrag = null;              // 3.2.0-beta.4: the rule that is dragged by its handle now (RtHookMove), or null
let rtOneHeld = null;           // 3.2.0-beta.4: printer 1's settings as its controls showed them when RtBuild began (RtConfigOf, while RtBuild has the controls out of the document)
const rtRuleRecs = new Map();   // 3.2.0-beta.5: place in the list -> { el, sig }: a rule of the rules section and what it was built from (RtBuildRules)


// ---- the settings of the action, cleaned ---------------------------------------------------------------------------------------

function RtLimits() {
    const r = pbStatus && isObj(pbStatus.routing) ? pbStatus.routing : {};
    const take = (value, fallback, max) => { const n = Math.round(num(value)); return n >= 1 ? Math.min(n, max) : fallback; };
    return {
        printers: take(r.maxPrinters, RT_DEFAULT_LIMITS.printers, RT_MAX_LIMITS.printers), rules: take(r.maxRules, RT_DEFAULT_LIMITS.rules, RT_MAX_LIMITS.rules),
        conditions: num(r.maxConditions) || RT_DEFAULT_LIMITS.conditions, valueChars: num(r.maxValueChars) || RT_DEFAULT_LIMITS.valueChars,
    };
}

const RtClamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(num(v))));

function RtCleanExtra(p) {
    p = isObj(p) ? p : {};
    return {
        ...(hasOwn(p, 'id') && typeof p.id === 'string' && p.id !== 'n1' && /^[a-z0-9]{1,16}$/.test(p.id) ? { id: p.id } : {}),
        printer: str(p.printer, 256).trim(),
        paperWidthMm: RtClamp(p.paperWidthMm == null ? 80 : p.paperWidthMm, 40, 110),
        paperSize: p.paperSize === 'letter' || p.paperSize === '4x6' ? p.paperSize : 'roll',          // 3.2.0-beta.2: or the card of 4 x 6 in
        mode: RT_MODES.includes(p.mode) ? p.mode : 'escpos',
        printProfile: RT_PROFILES.includes(p.printProfile) ? p.printProfile : 'bw',
        letterLayout: RtLayoutOf(p.letterLayout),                                               // 3.0.0-beta.10: the layout of a Letter page, scaled or message (a file or a status from before has none: scaled)
        letterImageFit: RtFitOf(p.letterImageFit),                                              // 3.0.0: how a picture is set in the large layout: fill, fit or stretch (a file or a status from before has none: fit)
        allowHighRoller: typeof p.allowHighRoller === 'boolean' ? p.allowHighRoller : true,
        allowImages: typeof p.allowImages === 'boolean' ? p.allowImages : true,                // 3.0.0-beta.9: pictures from links in messages print on this printer (a file from before has none: yes)
        allowYouTubeHighRoller: p.allowYouTubeHighRoller === true,                              // 3.0.2: off unless it is exactly true (the action leaves the key out of a printer that has it off)
        uncutHypeTrain: p.uncutHypeTrain === true,
        dither: RT_DITHERS.includes(p.dither) ? p.dither : 'floyd',
        cut: RT_CUTS.includes(p.cut) ? p.cut : 'partial',
        feedDots: RtClamp(p.feedDots == null ? 80 : p.feedDots, 0, 400),
        // 3.2.0: a Brother VC-500W sticker printer (a file or a status from before has none: Wi-Fi, no address, the printer's tape, vivid, a full cut)
        vcConnection: RT_VC_CONNECTIONS.includes(p.vcConnection) ? p.vcConnection : 'wifi',
        vcAddress: RtVcAddressClean(p.vcAddress),
        vcTapeMm: RtVcTapeOf(p.vcTapeMm),
        vcQuality: RT_VC_QUALITIES.includes(p.vcQuality) ? p.vcQuality : 'vivid',
        vcCut: RT_VC_CUTS.includes(p.vcCut) ? p.vcCut : 'full',
        vcMaxMm: RtVcMaxOf(p.vcMaxMm),                                                          // 3.2.1: the longest High Roller sticker (the action leaves the key out of a printer that has none)
        paperTray: RtTrayClean(p.paperTray),                                                    // 3.2.0-beta.3: the tray of its driver ('' = the one the driver chooses)
    };
}

function RtCleanCondition(c) {
    c = isObj(c) ? c : {};
    return { field: str(c.field, 64).trim(), op: str(c.op, 20).trim(), value: str(c.value, 48) };
}

function RtCleanRule(r, conditions) {
    r = isObj(r) ? r : {};
    return { to: Math.round(num(r.to)) || 1, trigger: str(r.trigger, 48).trim(), when: (Array.isArray(r.when) ? r.when : []).slice(0, conditions).map(RtCleanCondition),
             paperSize: RtRulePaperOf(r.paperSize), paperTray: RtTrayClean(r.paperTray) };          // 3.2.0-beta.3: what it prints on ('' = the printer's own)
}

function RtReadConfig(settings) {
    const st = isObj(settings) ? settings : {};
    const routing = isObj(st.routing) ? st.routing : {};
    const limits = RtLimits();
    const cfg = {
        extras: (Array.isArray(st.extraPrinters) ? st.extraPrinters : []).slice(0, limits.printers - 1).map(RtCleanExtra),
        routing: { routeAllElse: Math.round(num(routing.routeAllElse)) || 1, rules: (Array.isArray(routing.rules) ? routing.rules : []).slice(0, limits.rules).map(r => RtCleanRule(r, limits.conditions)),
                   stopAtFirstMatch: routing.stopAtFirstMatch === true },                // 3.2.0-beta.5: no key (a setup from before) = every rule is read
    };
    RtMarkGood(cfg);
    return cfg;
}

// ---- 3.2.0-beta.3: the trays of a printer, and the paper and the tray of a rule -----------------------------------------------
// A printer on the Windows printer driver takes a page (Letter or the card) from a tray of its driver: the one of its row Tray (paperTray, '' = the tray the driver chooses), or the one
// of the rule that chose it for an event. A rule of a printer on the Windows printer driver or the preview can name a paper (paperSize: '' = the printer's own, 'letter', '4x6') and, on
// the driver, a tray (paperTray: '' = the printer's own). The first rule of a printer that an event passes decides them (the action, Routing.Route). The trays a printer can choose are
// the ones the status lists for it (status.printers, trays), by their names as the driver gives them.
const RT_TRAY_MAX = 64;
const RT_TRAY_DEFAULT = "The driver's default tray";
const RT_TRAY_TEXT = 'The tray of the printer that a page or a card is taken from. A rule of this printer can choose another tray.';
const RT_RULE_PAPERS = ['', 'letter', '4x6'];
const RtRulePaperOf = (v) => RT_RULE_PAPERS.includes(v) ? v : '';

// The name of a tray, cleaned as the action cleans it (Routing.CleanTray, PB.Safe): a character that cannot be shown becomes a space, at most 64, no spaces at its ends
function RtTrayClean(v) {
    if (typeof v !== 'string') return '';
    let out = '';
    for (let i = 0; i < v.length && out.length < RT_TRAY_MAX; i++) {
        const c = v.charCodeAt(i);
        const bad = c < 32 || c === 127 || (c >= 128 && c < 160) || c === 0x2028 || c === 0x2029 || (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069) || c === 0x200E || c === 0x200F || c === 0x061C;
        out += bad ? ' ' : v[i];
    }
    if (out.length > 0 && /[\uD800-\uDBFF]/.test(out[out.length - 1])) out = out.slice(0, -1);
    return out.trim();
}

// Does the action know trays? (an action from before 3.2.0-beta.3 has no paperTray among its settings)
const RtTrayKnown = () => !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'paperTray');

// The settings of printer `slot` as the page shows them now: printer 1 from its controls, or, while RtBuild has them out of the document for a moment, as they were when it began
// (3.2.0-beta.4: until then from what the action holds, which is the old output or paper while a change of printer 1 waits for its save, so its rules were built for the old one)
const RtConfigOf = (slot) => slot === 1 ? (rt$('paperWidthMm') ? Rt1Config() : rtOneHeld || RtCleanExtra(pbStatus && isObj(pbStatus.settings) ? pbStatus.settings : {})) : (working ? working.extras[slot - 2] : null);

// The settings a rule gives its printer: the rule's paper, for the Windows printer driver and the preview
const RtWithRule = (c, rule) => rule && rule.paperSize && (c.mode === 'windows' || c.mode === 'png') ? Object.assign({}, c, { paperSize: rule.paperSize }) : c;

// The pages printer `slot` with the settings `c` prints: its own paper when that is a page, and the papers its rules name (only a printer on the driver or the preview has pages)
function RtPapersOf(c, slot) {
    const papers = new Set();
    if (RtIsLetter(c)) papers.add('letter');
    if (RtIsCard(c)) papers.add('4x6');
    if (working && (c.mode === 'windows' || c.mode === 'png')) { const named = RtRulePapers().get(slot); if (named) for (const p of named) papers.add(p); }
    return papers;
}

// 3.2.0-beta.8 (the audit of 19 October): the papers the rules name, by printer, read from the rules once until they change (RtEdit, or another working copy), not once for every card:
// with 100 printers and 300 rules the facts of the cards read the rules 30,000 times at every status and every key typed
let rtRulePapers = null;                        // { rules: the list they were read from, map: printer -> Set of papers }
function RtRulePapers() {
    if (rtRulePapers && rtRulePapers.rules === working.routing.rules) return rtRulePapers.map;
    const map = new Map();
    for (const r of working.routing.rules) if (r.paperSize) { if (!map.has(r.to)) map.set(r.to, new Set()); map.get(r.to).add(r.paperSize); }
    rtRulePapers = { rules: working.routing.rules, map };
    return map;
}

// Fills a list of trays: first `firstLabel` (the value ''), then the trays the status lists for printer `slot`, and a tray that is chosen but not listed. It is filled again only when
// its content changed.
function RtFillTraySelect(select, slot, value, firstLabel) {
    const info = RtPrinterInfo(slot);
    const trays = info && Array.isArray(info.trays) ? info.trays.map(RtTrayClean).filter(t => t) : [];
    const listed = !!info && Array.isArray(info.trays) && !info.traysNote;
    const items = [['', firstLabel]].concat(trays.map(t => [t, t]));
    const match = RtTrayOf(trays, value);                                                     // 3.2.0-beta.7: "Tray 1" is the driver's "Tray1"
    if (value && !match) items.push([value, listed ? `${value} (not a tray of this printer)` : value]);
    const shown = match || value;
    const sig = JSON.stringify([items, shown]);
    if (select._rtSig === sig) return;
    select._rtSig = sig;
    RtSetOptions(select, items, shown);
}

// 3.2.0-beta.7: the tray of the driver that a saved name means, as the action finds it (GdiPrinter.FindTray): the same name, or the same name with no spaces in it and in any
// capitals ("Tray 1" is Brother's "Tray1", "MPTray" its "MP Tray"), so a rule keeps its tray when the printer gets another driver. '' when the driver has none of that name.
function RtTrayOf(trays, value) {
    if (!value) return '';
    if (trays.includes(value)) return value;
    const key = (t) => String(t).replace(/\s+/g, '').toLowerCase();
    return trays.find(t => key(t) === key(value)) || '';
}

// What a rule prints on, for its sentence: ' on Letter paper', ' on a 4 x 6 in card from Tray 1', ' from MPTray', or '' when it prints on the printer's own paper and tray
function RtRulePrintsOn(rule) {
    const c = RtConfigOf(rule.to);
    if (!c || !(c.mode === 'windows' || c.mode === 'png')) return '';
    const paper = rule.paperSize === 'letter' ? 'Letter paper' : rule.paperSize === '4x6' ? 'a 4 x 6 in card' : '';
    const tray = c.mode === 'windows' && rule.paperTray && RtIsPage(RtWithRule(c, rule)) ? rule.paperTray : '';
    return (paper ? ' on ' + paper : '') + (tray ? ' from ' + tray : '');
}

// The row of a rule that says what it prints on: the paper (a printer on the Windows printer driver or the preview) and the tray (on the driver, for a page)
function RtBuildRulePaper(ri, rule, c) {
    const own = RtPaperText(c, rule.to);
    const paper = RtFocus(RtSelect([['', `The printer's paper (${own})`], ['letter', 'Letter (8.5 x 11 in)'], ['4x6', '4 x 6 in card (landscape)']], rule.paperSize, { 'aria-label': `Paper of rule ${ri + 1}` }), `rz${ri}`);
    paper.addEventListener('change', () => paper.isConnected !== false && RtEdit(w => { const r = RtRuleAt(w, ri); if (r) r.paperSize = RtRulePaperOf(paper.value); }, true));
    const row = h('div', { class: 'rule-paper' }, h('span', { class: 'rule-paper-label' }, 'Prints on'), paper);
    if (c.mode === 'windows' && RtTrayKnown() && RtIsPage(RtWithRule(c, rule))) {
        const tray = RtFocus(h('select', { 'aria-label': `Tray of rule ${ri + 1}` }), `ry${ri}`);
        RtFillTraySelect(tray, rule.to, rule.paperTray, `The printer's tray (${c.paperTray || "the driver's default"})`);
        tray.addEventListener('change', () => tray.isConnected !== false && RtEdit(w => { const r = RtRuleAt(w, ri); if (r) r.paperTray = RtTrayClean(tray.value); }, true));
        row.append(h('span', { class: 'rule-paper-label' }, 'from'), tray);
    }
    return row;
}

// The paper and the tray a printer of the route check prints it on, for its sentence ('on a 4 x 6 in card from MPTray'), or '' for the printer's own
function RtChoicePhrase(choice) {
    const paper = choice.paperSize === 'letter' ? 'on Letter paper' : choice.paperSize === '4x6' ? 'on a 4 x 6 in card' : '';
    const tray = RtTrayClean(choice.paperTray);
    return [paper, tray ? 'from ' + tray : ''].filter(x => x).join(' ');
}

// A printer of the list as it is sent to the action: cleaned (RtCleanExtra), and (3.2.0-beta.3) without a tray when it has none, as the action leaves the key out of its status then:
// a printer with no tray is sent as it was before trays, and a restored file is found again in the status
function RtExtraForSending(p) {
    const c = RtCleanExtra(p);
    if (!c.paperTray) delete c.paperTray;
    return c;
}

// A rule that can be sent: its printer is there, it has no more conditions than the action keeps, and it is complete
function RtRuleSavable(r, count, limits) {
    if (!(r.to >= 1 && r.to <= count) || r.when.length > limits.conditions || RtRuleProblem(r) !== '') return false;
    return r.when.every(c => c.value.trim().length <= limits.valueChars);
}

// The part of a rule that its last complete version keeps: the trigger, the conditions, (3.2.0-beta.3) the paper and the tray, and (3.2.0-beta.5) the printer, which a rule can
// change now: a rule that is being edited stays in force on the printer it had
const RtPart = (r) => ({ to: r.to, trigger: r.trigger, when: r.when.map(c => ({ field: c.field, op: c.op, value: c.value })), paperSize: r.paperSize || '', paperTray: r.paperTray || '' });

// Remembers the complete version of every rule that is complete now
function RtMarkGood(cfg) {
    const count = 1 + cfg.extras.length;
    const limits = RtLimits();
    for (const r of cfg.routing.rules) if (RtRuleSavable(r, count, limits)) r.good = RtPart(r);
}

// What the action is sent. A rule that is not complete is sent as it was when it was last complete, or not at all when it never was.
function RtForSaving(cfg) {
    const limits = RtLimits();
    const count = 1 + cfg.extras.length;
    const rules = [];
    for (const r of cfg.routing.rules) {
        const part = RtRuleSavable(r, count, limits) ? RtPart(r) : (r.good && r.good.to >= 1 && r.good.to <= count ? r.good : null);
        if (!part || rules.length >= limits.rules) continue;
        const sent = { to: part.to, trigger: part.trigger, when: part.when.map(c => ({ field: c.field, op: c.op, value: RtNeedsValue(c.op) ? c.value.trim() : '' })) };
        if (part.paperSize) sent.paperSize = part.paperSize;             // 3.2.0-beta.3: only what a rule names: a rule on its printer's own paper and tray is sent as before
        if (part.paperTray) sent.paperTray = part.paperTray;
        rules.push(sent);
    }
    const rest = cfg.routing.routeAllElse;
    const routing = { routeAllElse: rest >= 1 && rest <= count ? rest : 1, rules };
    if (cfg.routing.stopAtFirstMatch) routing.stopAtFirstMatch = true;          // 3.2.0-beta.5: only while the first match decides: a setup that reads every rule is sent as before
    return { extraPrinters: cfg.extras.map(RtExtraForSending), routing };
}

const RtCanon = (cfg) => JSON.stringify(RtForSaving(cfg));

function RtWaiting() {
    return !!pendingSettings && (hasOwn(pendingSettings, 'extraPrinters') || hasOwn(pendingSettings, 'routing') || hasOwn(inFlight, 'extraPrinters') || hasOwn(inFlight, 'routing'));
}

function RtQueueChangesPending(checkSlot = 0) {
    if (!sbConnected || !statusSeen || !pbStatus || restoreSent || RtWaiting() ||
        ['printer', 'vcConnection', 'vcAddress'].some(Protected)) return true;
    // A check can carry the unsent Thermal output pick for this exact queue.
    // Queue mutations and checks for a different printer must still wait.
    if (Protected('mode')) {
        const condition = pendingSettings.ifPrinter;
        if (checkSlot !== 1 || pendingSettings.mode !== 'escpos' ||
            !Array.isArray(condition) || condition.length !== 1 || !condition[0]?.startsWith('q:') ||
            RtPickKey(condition[0]) !== RtPickKey(RtPrinterIdentity(pbStatus.settings))) return true;
    }
    // Focus or a late edit can leave different cards on screen after a status.
    const saved = pbStatus.settings.extraPrinters || [];
    return !!working && (saved.length !== working.extras.length || working.extras.some((p, i) =>
        !saved[i] || p.id !== saved[i].id || RtPrinterIdentity(p) !== RtPrinterIdentity(saved[i])));
}


// ---- looking things up -----------------------------------------------------------------------------------------------------------

// 3.4.0-beta.5 (U5, the owner's card): the kind of a free print (the core's PbTicketUse.KindField) is a parameter of a channel point reward, shown as "Free print".
// Its value is picked from the streamer's kinds, never typed. A rule "Free print is <kind>" and nothing else is that kind's rule, so the core sets the kind's printer
// in the tickets card from it (PbTicketSettings.SyncKindRules). Only names of a kind's form are offered (a-z 0-9 - _, 1 to 20), each once, read from the settings.
const RT_KIND_TRIGGER = 'TwitchRewardRedemption';
const RT_KIND_FIELD = 'pbTicketKind';
const RT_KIND_NAME = /^[a-z0-9_-]{1,20}$/;
function RtKindNames() {
    let list;
    try { list = typeof TkSetting === 'function' ? TkSetting('ticketKinds') : undefined; } catch (e) { list = undefined; }
    const names = [];
    for (const k of Array.isArray(list) ? list.slice(0, 64) : []) {
        const n = k && typeof k === 'object' && typeof k.name === 'string' ? k.name : '';
        if (RT_KIND_NAME.test(n) && !names.includes(n)) names.push(n);
    }
    return names;
}
// PbTicketSettings.SyncKindRules matches a single exact condition against the configured kinds.
function RtRuleKindName(r) {
    const c = r.trigger === RT_KIND_TRIGGER && r.when && r.when.length === 1 && r.when[0];
    return c && c.field === RT_KIND_FIELD && c.op === 'is' && RtKindNames().includes(c.value) ? c.value : '';
}
const RtKindField = () => ({ name: RT_KIND_FIELD, label: 'Free print', group: 'Free-print tickets', type: 'text', plain: true, exact: true, choices: RtKindNames().map(n => [n, n]) });
const RtFieldsOf = (triggerId) => !RT_TRIGGERS.has(triggerId) ? [] : triggerId === RT_KIND_TRIGGER ? RT_TRIGGERS.get(triggerId).fields.concat([RtKindField()]) : RT_TRIGGERS.get(triggerId).fields;
const RT_YOUTUBE_MONEY = ['YouTubeSuperChat', 'YouTubeSuperSticker'];      // 3.0.9: their microAmount is tested in the streamer's currency (Routing.Passes)
const RtFieldInfo = (triggerId, name) => RtFieldsOf(triggerId).find(f => f.name === name) || null;
// The core compares by operator. Older rules and custom parameters can use a
// different type from the catalog. Show those tests with their original values.
const RtKindOf = (rule, cond) => RT_OP_KIND[cond.op] || RtFieldInfo(rule.trigger, cond.field)?.type || 'text';
function RtConditionInfo(rule, cond) {
    const info = RtFieldInfo(rule.trigger, cond.field);
    return !cond.custom && info && info.type === RtKindOf(rule, cond) ? info : null;
}

function RtDefaultOp(kind) { return kind === 'number' ? '>=' : kind === 'flag' ? 'yes' : 'is'; }

// A value as the person reads it: a choice by its name, a scaled number in its own unit
function RtValueText(info, cond) {
    if (!RtNeedsValue(cond.op)) return '';
    if (info && info.choices) {
        const hit = info.choices.find(c => c[0] === cond.value);
        if (hit) return hit[1];
    }
    if (info && info.factor && cond.value !== '' && isFinite(Number(cond.value))) return String(Number(cond.value) / info.factor);
    return cond.value === '' ? '...' : cond.value;
}

function RtConditionText(rule, cond) {
    const info = RtConditionInfo(rule, cond);
    const label = info ? info.label : (cond.field || '...');
    const op = RT_OP_NAME[cond.op] || '...';
    const value = RtValueText(info, cond);
    return `${label} ${op}${value === '' ? '' : ' ' + (RtKindOf(rule, cond) === 'text' && !(info && info.choices) ? '"' + value + '"' : value)}`;
}

// "Prints every Twitch Cheer where Bits is greater than 500 and Message is not empty." The trigger is named as a phrase: the platform and the event
function RtTriggerPhrase(id) {
    if (RT_FAMILIES.has(id)) { const text = RT_FAMILIES.get(id).label; return text.charAt(0).toLowerCase() + text.slice(1); }
    const t = RT_TRIGGERS.get(id);
    return t ? `${t.platform} ${t.label}` : id;
}

function RtRuleSentence(rule) {
    const every = RT_FAMILIES.has(rule.trigger) ? '' : 'every ';
    const where = rule.when.map(c => RtConditionText(rule, c)).join(' and ');
    return `Prints ${every}${RtTriggerPhrase(rule.trigger)}${where ? ' where ' + where : ''}${RtRulePrintsOn(rule)}.`;
}

// What is missing from a rule, or '' when the rule is complete
function RtRuleProblem(rule) {
    if (!(rule.to >= 1)) return 'Choose a printer.';                       // 3.2.0-beta.5: a new rule has none until one is chosen
    if (!RT_TRIGGER_NAME.test(rule.trigger)) return 'Pick a trigger.';
    for (const c of rule.when) {
        const label = RtFieldInfo(rule.trigger, c.field) ? RtFieldInfo(rule.trigger, c.field).label : c.field;
        if (!RT_FIELD_NAME.test(c.field)) return 'Name the parameter.';
        if (!RT_OP_KIND[c.op]) return 'Pick a test for ' + label + '.';
        if (RtNeedsValue(c.op) && c.value.trim() === '') return 'Give ' + label + ' a value.';
        if (RT_OP_KIND[c.op] === 'number' && !isFinite(Number(c.value))) return 'The value of ' + label + ' is not a number.';
    }
    return '';
}

// The line under a rule: what it does, or what is missing and what happens meanwhile
function RtRuleLine(rule) {
    const problem = RtRuleProblem(rule);
    if (!problem) return RtRuleSentence(rule);
    return `${problem} ${rule.good ? 'Until then the rule stays as it was last saved.' : 'Until then the rule is not saved.'}`;
}


// ---- the status of each printer -----------------------------------------------------------------------------------------------

function RtPrinterInfo(slot) {
    const list = pbStatus && Array.isArray(pbStatus.printers) ? pbStatus.printers : [];
    if (rtInfoList !== list) {
        rtInfoList = list;
        rtInfoMap = new Map();
        for (const p of list) if (!rtInfoMap.has(p.slot)) rtInfoMap.set(p.slot, p);
    }
    return rtInfoMap.get(slot) || null;
}

function RtPrinterName(slot) {
    if (slot > 1 && working && working.extras[slot - 2]) {
        const e = working.extras[slot - 2];
        return RtIsStickerWifi(e) ? e.vcAddress : e.printer;          // what the person chose, before the action has answered (3.2.0: a sticker printer on Wi-Fi is its address)
    }
    if (slot === 1) {
        // 3.2.0: printer 1 as a sticker printer on Wi-Fi is the address in its box. The rows of printer 1 are out of the document for a moment while the cards are built
        // (RtBuild moves them), and this is called from there too, so a box that cannot be found falls through to the name the action reported (its address as well).
        const mode = rt$('mode'), connection = rt$('vcConnection'), address = rt$('vcAddress');
        if (mode && connection && address && mode.value === 'vc500w' && connection.value !== 'usb') return address.value.trim();
    }
    const info = RtPrinterInfo(slot);
    return info && info.name ? info.name : '';
}

// The output of a printer as it is set now. Printer 1 has its own control.
function RtModeOf(slot) {
    if (slot === 1) return rt$('mode').value;
    return working && working.extras[slot - 2] ? working.extras[slot - 2].mode : '';
}

// The words on the right of the heading of a card
function RtCardName(slot) {
    if (RtModeOf(slot) === 'png') return 'Preview only';
    if (RtModeOf(slot) === 'vc500w' && RtIsStickerWifi(slot === 1 ? Rt1Config() : working.extras[slot - 2])) return RtPrinterName(slot) || 'No address yet';
    return RtPrinterName(slot) || (slot === 1 ? 'Auto-detect' : 'Not set up yet');
}

const RtPrinterLabel = (slot) => `Printer ${slot}` + (RtPrinterName(slot) ? ` (${RtPrinterName(slot)})` : '');

// A printer in a list, as number and name: "12: Receipt B"
function RtPickLabel(slot) {
    if (RtMissingAddress(RtConfigOf(slot))) return `${slot}: no Wi-Fi address`;
    const name = RtPrinterName(slot);
    return `${slot}: ${name || (RtModeOf(slot) === 'png' ? 'Preview only' : slot === 1 ? 'Auto-detect' : 'not set up')}`;
}

// The stored Windows queue cannot deliver to a Wi-Fi sticker printer, even on printer 1.
function RtMissingAddress(c) {
    return RtIsStickerWifi(c) && !RtVcAddressClean(c.vcAddress);
}

function RtSetUp(slot) {
    const c = RtConfigOf(slot);
    if (RtIsStickerWifi(c)) return !RtMissingAddress(c);
    return slot === 1 || (!!c && (!!c.printer || c.mode === 'png'));
}

// A hold is independent of the last Windows reading. Missing evidence is a warning, not proof of failure.
function RtQueueProblem(p) {
    if (!p || p.mode === 'png' || !p.name) return null;
    const guard = p.care?.guard;
    const held = guard?.held ? guard.text || 'This printer is held back.' : p.outbox?.hold;
    const q = p.queue;
    const fault = q && (q.state === 'error' || q.state === 'stale');
    if (held) return { text: fault && q.text && q.text !== held ? held + ' ' + q.text : held, hard: true };
    if (fault) return { text: q.text || 'the print queue has a problem', hard: true };
    if (q?.state !== 'ok') return { text: q?.text || 'Printer status is unknown.', hard: false, unknown: true };
    return null;
}

// What is wrong with a printer in the status, as { text, hard } or null. hard: it cannot print. The text is short. The preview mode has nothing that can be wrong.
function RtStatusProblem(p) {
    if (!p || p.mode === 'png') return null;
    if (p.mode === 'vc500w' && p.sticker && p.sticker.connection === 'wifi' && !p.name) return { text: 'no address', hard: true };      // 3.2.0
    if (!p.name) return { text: p.note ? 'not installed' : p.slot === 1 ? 'no printer found' : 'not set up', hard: true };
    const problem = RtQueueProblem(p);
    if (problem) return problem;
    if (p.note) return { text: p.note, hard: false };
    return null;
}

// What is wrong with the printer of a card: what the person set and what the action answered. Null when nothing is.
function RtCardProblem(slot) {
    const mode = RtModeOf(slot);
    if (mode === 'png') return null;
    if (mode === 'vc500w' && RtIsStickerWifi(slot === 1 ? Rt1Config() : working.extras[slot - 2]) && !RtPrinterName(slot)) return { text: 'no address', hard: true };      // 3.2.0
    if (slot > 1 && !RtSetUp(slot)) return { text: 'not set up', hard: true };
    const info = RtPrinterInfo(slot);
    if (!info) return null;
    if (slot > 1 && !info.name && !info.note) return null;            // the action has not answered yet for a printer that was just chosen
    return RtStatusProblem({ ...info, slot, mode });
}

// A card is open when the person opened it, or when nobody said anything and the cards start open. Every card can be closed, printer 1 as well (3.0.0-beta.4).
function RtLoadOpenState() {
    if (rtOpenState !== null) return;
    rtOpenState = {};
    try {
        const saved = JSON.parse(store.get(RT_CARDS_KEY) || '{}');
        if (isObj(saved)) for (const key of Object.keys(saved)) if (/^[0-9]{1,3}$/.test(key) && typeof saved[key] === 'boolean') rtOpenState[key] = saved[key];
    } catch (e) { }
}

function RtIsOpen(slot) {
    RtLoadOpenState();
    if (hasOwn(rtOpenState, String(slot))) return rtOpenState[String(slot)];
    return rtDefaultOpen !== false;
}

function RtSaveOpenState() { store.set(RT_CARDS_KEY, JSON.stringify(rtOpenState)); }

function RtSetOpen(slot, open) {
    RtLoadOpenState();
    rtOpenState[String(slot)] = open;
    RtSaveOpenState();
}

// A printer is taken away: the choices of the cards after it move up with their cards
function RtShiftOpen(slot) {
    RtLoadOpenState();
    const next = {};
    for (const key of Object.keys(rtOpenState)) {
        const n = parseInt(key, 10);
        if (n < slot) next[key] = rtOpenState[key];
        else if (n > slot) next[String(n - 1)] = rtOpenState[key];
    }
    rtOpenState = next;
    RtSaveOpenState();
}


// ---- small builders for the controls ------------------------------------------------------------------------------------------

// items: [value, text, disabled?] or { label, items: [...] } for a group
function RtSelect(items, current, attrs) {
    const select = h('select', attrs);
    const add = (parent, item) => {
        const o = document.createElement('option');
        o.value = item[0]; o.textContent = item[1];
        if (item[2]) o.disabled = true;
        parent.append(o);
    };
    for (const item of items) {
        if (Array.isArray(item)) add(select, item);
        else {
            const g = document.createElement('optgroup');
            g.label = item.label;
            for (const sub of item.items) add(g, sub);
            select.append(g);
        }
    }
    select.value = current;
    if (select.selectedIndex < 0 && select.options.length) select.selectedIndex = 0;
    return select;
}

// Fills a list that is already on the page with these entries ([value, text, disabled?]) and chooses one
function RtSetOptions(select, items, current) {
    select.replaceChildren(...items.map(item => {
        const o = document.createElement('option');
        o.value = item[0]; o.textContent = item[1];
        if (item[2]) o.disabled = true;
        return o;
    }));
    select.value = current;
    if (select.selectedIndex < 0 && select.options.length) select.selectedIndex = 0;
}

function RtRow(label, description, control, extraClass) {
    return h('div', { class: extraClass ? `setting ${extraClass}` : 'setting' }, h('div', null, h('div', { class: 'setting-label' }, label), description ? h('div', { class: 'setting-description' }, description) : null), control);
}

function RtFocus(el, key) { el.setAttribute('data-k', key); return el; }


// ---- editing ----------------------------------------------------------------------------------------------------------------------

// 3.4.0-beta.4 (FU2.1): a save of the printers that no status confirmed within its window can still reach the action. Streamer.bot runs the action's commands one after the
// other, so a busy action takes the save later, and a later status carries it. When the window ends the page shows what the action reported (WindowEnded), as for any save
// nobody confirms, and it keeps what that send changed (RtLateNote). The next edit of the printers starts from the action's newest list with those changes made again
// (RtLateMerge), so that edit never sends the old value of a printer that the late save changes. A part that the action's list changed meanwhile keeps the action's value.
// A send that failed did not reach the action, and its changes are not kept (RtLateFailed).
let rtLate = null;
// rtLate: { send, check, base, sent }, the send number and status tag, starting list and sent list
let rtLateUsed = false;
// rtLateUsed: the edit being made started from such a list, so its cards are made again
const RT_LATE_DEPTH = 8;
// RT_LATE_DEPTH: how deep RtMerge3 looks into the lists. A value nested deeper is compared as a whole
const RT_LATE_NONE = Symbol('none');
const RtSaved = (settings) => RtForSaving(RtReadConfig(settings));
const RtLateKey = (o, k) => hasOwn(o, k) ? o[k] : RT_LATE_NONE;

// A save replaces both lists. Bind it to the status the edit started from, even
// across a failed send or a copy on Test print. Never put these IDs in backups.
const rtListEdits = new WeakMap();
let rtListSent = null;

// A named kind edit can change the rules without sending either list. Hold a
// subsequent replacement until that edit is acknowledged on the exact lists
// we expected. A named edit can itself land on another dock's newer settings.
function RtKindDependency(previous) {
    if (!tkByName || !tkSentIds.size) return null;
    const edits = TkOrdered().filter(e => e.id && (e.field === 'slot' || e.field === 'paper' || (e.field === 'exists' && e.value.remove)));
    if (!edits.length) return null;
    const expected = RtSaved(TkView({ ...pbStatus.settings, ...previous?.sent }, edits));
    return { ids: new Set(edits.map(e => e.id)), expected, deadline: Date.now() + IN_FLIGHT_MS };
}
const RtKindWait = () => rtListEdits.get(pendingSettings.routing)?.named;

function RtStageLists(patch) {
    const pending = rtListEdits.get(pendingSettings.routing);
    const previous = hasOwn(inFlight, 'routing') || hasOwn(inFlight, 'extraPrinters') ||
        rtLateUsed || (pending?.after && pending.after === rtListSent?.id) ? rtListSent : null;
    rtListEdits.set(patch.routing, {
        base: pending?.revision && pending.revision === pbStatus?.routingRevision ? pending.base : RtSaved({ ...pbStatus?.settings }),
        sent: patch, revision: pbStatus?.routingRevision,
        named: pending?.named || RtKindDependency(previous),
        id: pbStatus?.routingRevision ? TkRandomId() : '', after: previous?.id, prior: previous
    });
    pendingSettings.extraPrinters = patch.extraPrinters;
    pendingSettings.routing = patch.routing;
}

function RtGuardLists(patch) {
    const edit = rtListEdits.get(patch.routing);
    return edit?.revision ? { ifRoutingRevision: edit.revision, routingEditId: edit.id,
        ...(edit.after ? { afterRoutingEdit: edit.after } : {}) } : {};
}

function RtListsSent(patch, send) {
    const edit = rtListEdits.get(patch.routing);
    if (edit) rtListSent = { ...edit, send, check: inFlight.routing?.check };
}

// The window of a send ended with no status that carries it. late: the values that send carried, by setting id. send: its number
function RtLateNote(late, send) {
    if (!hasOwn(late, 'extraPrinters') && !hasOwn(late, 'routing')) return;
    if (!pbStatus || !isObj(pbStatus.settings) || !hasOwn(pbStatus.settings, 'extraPrinters') || !hasOwn(pbStatus.settings, 'routing')) { rtLate = null; return; }
    const original = rtListSent?.send === send ? rtListSent : null;
    const base = original?.base || RtSaved(pbStatus.settings);
    const sent = original?.sent || RtSaved({ extraPrinters: hasOwn(late, 'extraPrinters') ? late.extraPrinters : base.extraPrinters, routing: hasOwn(late, 'routing') ? late.routing : base.routing });
    rtLate = CanonicalJson(sent) === CanonicalJson(base) ? null : { send, check: original?.check, base, sent };
}

// A send that failed did not reach the action: what it changed is not made again
function RtLateFailed(send) {
    if (rtLate && rtLate.send === send) rtLate = null;
    if (rtListSent?.send === send) rtListSent = null;
}

// The connection changed (SetConnectionState): a send kept from before is not made again. A Streamer.bot that restarted has dropped it, and the page shows what the action
// reports on the new connection (Validator 1, U8 review: Streamer.bot answers a command when it queues it, so a save it loses later never fails in the page)
function RtLateForget() {
    rtLate = null;
    rtListSent = null;
}

// Three versions of a value: the one a change started from (base), the one with the change (ours) and the newest (theirs). A part that only one of ours and theirs changed
// takes that change, and a part both changed takes theirs. Objects are merged key by key and lists of the same length place by place, at most RT_LATE_DEPTH levels deep.
// A key is set as an own property, so no key of a status (such as __proto__) can change the object itself.
function RtMerge3(base, ours, theirs, depth) {
    const b = CanonicalJson(base), o = CanonicalJson(ours), t = CanonicalJson(theirs);
    if (o === b) return theirs;
    if (t === b || t === o) return ours;
    if (depth < RT_LATE_DEPTH) {
        if (isObj(base) && isObj(ours) && isObj(theirs)) {
            const out = {};
            const keys = new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)]);
            for (const k of keys) {
                const v = RtMerge3(RtLateKey(base, k), RtLateKey(ours, k), RtLateKey(theirs, k), depth + 1);
                if (v !== RT_LATE_NONE) Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true });
            }
            return out;
        }
        if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs) && base.length === ours.length && ours.length === theirs.length)
            return base.map((x, i) => RtMerge3(x, ours[i], theirs[i], depth + 1));
    }
    return theirs;
}

// Does the newest list (theirs) hold every part that the kept send changed (from base to ours) at the value it sent? Then that send has reached the action.
function RtLateLanded(base, ours, theirs, depth) {
    const b = CanonicalJson(base), o = CanonicalJson(ours), t = CanonicalJson(theirs);
    if (o === b || t === o) return true;
    if (depth >= RT_LATE_DEPTH) return false;
    if (isObj(base) && isObj(ours) && isObj(theirs))
        return [...new Set([...Object.keys(base), ...Object.keys(ours)])].every(k => RtLateLanded(RtLateKey(base, k), RtLateKey(ours, k), RtLateKey(theirs, k), depth + 1));
    if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs) && base.length === ours.length && ours.length === theirs.length)
        return base.every((x, i) => RtLateLanded(x, ours[i], theirs[i], depth + 1));
    return false;
}

// Every status (PrintersRender): once a status carries the kept send's changes, the late save has reached the action and nothing is kept. A later change of those parts
// (another dock that puts them back) is then the newest value and is never undone by this page (Validator 1, U8 review)
function RtLateSeen(settings) {
    if (!rtLate || !isObj(settings) || !hasOwn(settings, 'extraPrinters') || !hasOwn(settings, 'routing')) return;
    if (RtLateLanded(rtLate.base, rtLate.sent, RtSaved(settings), 0)) rtLate = null;
}

// The action's newest list (from, as RtReadConfig reads it) with the changes of the kept send made again, or from itself when there is nothing to make again. The kept send is
// used once: the edit that starts from the result sends its changes. When the action's printers or rules are no longer in the places that the kept send started from, its
// changes are not made again and the page shows the action's list (RtFromNewest).
function RtLateMerge(from) {
    const late = rtLate;
    rtLate = null;
    if (!late || RtPlaces(RtReadConfig(late.base)) !== RtPlaces(from)) return from;
    const theirs = RtForSaving(from);
    const merged = RtMerge3(late.base, late.sent, theirs, 0);
    if (CanonicalJson(merged) === CanonicalJson(theirs)) return from;
    return RtReadConfig(merged);
}

// 3.2.0-beta.9 (the owner, 20 October 2026: printer 3's Allow YouTube High Roller prints was off after a reload): the page saves the whole list of the printers and the rules, and
// it keeps its own list while a control of the printer cards has the focus (PrintersRender), so a page whose list was older than the action's (another dock, or another window
// of the dock, had changed it meanwhile) wrote the older values back with its next change. An edit now starts from the action's newest list when the page holds no change of its
// own that waits (RtWaiting: that list is ahead of the action's, and is kept). When printers or rules were added, removed or moved meanwhile (another printer or rule in a place,
// RtPlaces), the change the person made may not be the one they saw: the page shows the newest list, makes no change, and says so in the line under Settings.
const RT_NEWER_TEXT = 'The printers or the rules were changed somewhere else, for example in another dock. The dock shows them as they are now: make your change again.';
// Rule and condition controls refer to indices. Include every ordered condition
// and paper override, even for neighboring rules with the same trigger and slot.
const RtSlots = extras => JSON.stringify(extras.map(e => [e.id, e.printer, e.vcAddress]));
const RtPlaces = cfg => JSON.stringify([RtSlots(cfg.extras), cfg.routing.rules.map(RtPart)]);

function RtCheckLists(editing = false, reconnect = false, refused = false) {
    const pending = rtListEdits.get(pendingSettings.routing);
    const edit = pending || rtListSent;
    if (pending?.named) {
        const named = pending.named;
        const waiting = [...named.ids].some(id => tkSentIds.has(id));
        if (!refused && !reconnect && waiting && Date.now() < named.deadline) return true;
        if (refused || reconnect || waiting || !SameValue(RtSaved({ ...pbStatus.settings }), named.expected))
            return RtRejectLists('The rule edit was not saved. Check the ticket kind and the current rules, then make your change again.');
        pending.base = named.expected;
        pending.revision = pbStatus.routingRevision;
        pending.named = pending.prior = pending.after = null;
        return true;
    }
    if (!edit || !RtWaiting() || !pbStatus || (edit.revision && edit.revision === pbStatus.routingRevision)) return true;
    // Read the actual saved lists without the local ticket editor overlay.
    const current = RtSaved({ ...pbStatus.settings });
    if (SameValue(current, edit.base)) {
        // ReconcileSaves already checked the endpoint and both original lists
        // before allowing an unsent Add to resume across a core restart.
        if (reconnect && pending && !pending.prior && pbStatus.routingRevision) pending.revision = pbStatus.routingRevision;
        return true;
    }
    if (SameValue(current, edit.sent)) return true;
    // The first of several queued saves can answer while a later edit is still
    // being typed. Retain each predecessor until its status arrives. For repeated
    // values prefer the echoed request ID, otherwise acknowledge the oldest match.
    let matched = null;
    for (let prior = edit.prior; prior; prior = prior.prior) {
        if (prior.confirmed && prior.confirmed !== pbStatus.routingRevision) continue;
        if (!SameValue(current, prior.sent)) continue;
        matched = prior;
        if (prior.check && prior.check === pbStatus.restoreCheck) break;
    }
    if (matched) {
        matched.confirmed = pbStatus.routingRevision;
        matched.prior = null;
        return true;
    }
    // A different setting on the same printer can be merged without moving a
    // control. Do not carry a change across a rule or printer identity change.
    if (working && SameValue(current.routing, edit.base.routing) &&
        RtSlots(current.extraPrinters) === RtSlots(edit.base.extraPrinters) && RtSlots(working.extras) === RtSlots(current.extraPrinters)) {
        if (pending || editing) {
            working.extras = RtMerge3(edit.base.extraPrinters, edit.sent.extraPrinters, current.extraPrinters, 0).map(RtCleanExtra);
            if (pending) RtStageLists({ extraPrinters: working.extras.map(RtExtraForSending), routing: { ...pending.sent.routing } });
        }
        return true;
    }
    return RtRejectLists(RT_NEWER_TEXT);
}

function RtRejectLists(message) {
    // A timeout or a failed request must not put this stale pair back.
    for (const key of ['extraPrinters', 'routing']) {
        delete pendingSettings[key];
        delete inFlight[key];
        if (hasOwn(awaitingSave, key)) ForgetSaveMark(lastSendOf[key]);
        delete lastSendOf[key];
        unconfirmedSettings.delete(key);
    }
    RtLateForget();
    working = RtReadConfig(pbStatus.settings);
    rtElseSig = '';
    rt$('allMatches').checked = !working.routing.stopAtFirstMatch;
    rtRecs.clear(); rtRuleRecs.clear();
    RtBuild();
    RtRefreshWords();
    SayChangedElsewhere(message);
    return false;
}

function RtFromNewest(globalRouting = false, typing = null) {
    if (!statusSeen) return false;
    if (RtWaiting()) return RtCheckLists(true);
    if (!pbStatus || !isObj(pbStatus.settings) || !hasOwn(pbStatus.settings, 'extraPrinters') || !hasOwn(pbStatus.settings, 'routing')) return true;
    const fromAction = RtReadConfig(pbStatus.settings);
    // 3.4.0-beta.4 (FU2.1): with the changes of a send that no status confirmed made again (RtLateMerge)
    const late = rtLate;
    const incoming = RtLateMerge(fromAction);
    if (incoming !== fromAction) rtLateUsed = true;
    if (RtCanon(incoming) === RtCanon(working)) return true;
    const placesKept = RtPlaces(incoming) === RtPlaces(working);
    const localMerge = incoming !== fromAction && RtPlaces(fromAction) === RtPlaces(working);
    // A timed-out keystroke can be the only difference between the
    // confirmed list on screen and our late save. The next keystroke
    // replaces that exact field. Start it from the confirmed rule, also
    // keeping the confirmed fallback if the new value is incomplete.
    if (localMerge && typing) {
        const { ri, ci, key } = typing;
        const previous = RtCondAt(fromAction, ri, ci);
        const candidate = RtForSaving(incoming);
        const condition = RtCondAt(candidate, ri, ci);
        if (previous && condition) {
            condition[key] = previous[key];
            if (SameValue(candidate, RtForSaving(fromAction))) {
                working = fromAction;
                return true;
            }
        }
    }
    // Even our own late save can put another printer in the slot the user clicked.
    // Show the merged list first. Applying the click as well could remove two printers.
    working = incoming;
    // A policy toggle can carry our own late change through a full rebuild.
    // A reorder from another dock must first rebind the visible controls.
    if (placesKept || (globalRouting && localMerge)) return true;
    // A refused click sends nothing, so it must not consume a late change.
    if (incoming !== fromAction) rtLate = late;
    SayChangedElsewhere(incoming !== fromAction ? 'A previous change is still unconfirmed. Check the printer list before editing it again.' : RT_NEWER_TEXT);
    if (globalRouting) rt$('allMatches').checked = !working.routing.stopAtFirstMatch;
    rtRecs.clear(); rtRuleRecs.clear();                      // every card and rule is drawn again: the control the person used shows what the action has
    RtBuild();
    RtRefreshWords();
    return false;
}

// Records an edit. rebuild: make the cards that changed again (a change of structure or of a list), else only the words that depend on what was typed.
function RtEdit(change, rebuild, globalRouting = false, typing = null) {
    rtLateUsed = false;
    if (!RtFromNewest(globalRouting, typing)) return;
    change(working);
    RtFinishEdit(rebuild);
}

function RtFinishEdit(rebuild) {
    RtClearCheck();
    // 3.4.0-beta.4 (FU2.1): the list now holds the changes of a late send again, and every card and rule is drawn again so its controls show them
    if (rtLateUsed) { rtRecs.clear(); rtRuleRecs.clear(); rebuild = true; }
    rtRulePapers = null;                                       // 3.2.0-beta.8: the rules may have changed in place (RtRulePapers)
    RtMarkGood(working);
    rtFocusKey = rebuild && document.activeElement && document.activeElement.getAttribute ? (document.activeElement.getAttribute('data-k') || '') : '';
    RtStageLists(RtForSaving(working));
    saveFailedNote = '';                                       // an edit starts a new try
    clearTimeout(saveTimer);
    saveTimer = setTimeout(SaveSettings, 400);
    if (rebuild) RtBuild();
    else { RtRefreshWords(); if (rtCheckSig) RtBuildCheck(); }  // a custom parameter can be renamed in place
}

// ---- printers that may not take ESC/POS (3.0.0-beta.4) ---------------------------------------------------------------------
// ESC/POS is a command language. A printer that does not understand it prints pages of strange characters or keeps the job stuck, and the receipts behind it wait. The action says three
// things about each printer (the care part of the status): what Windows suggests about its queue, whether Printer Bot holds it back because a job does not leave its queue, and the
// answer to "Check this printer", which sends one short test line after the person asked for it. Under the printer of each card (and under printer 1 when it is alone) this block shows
// what is worth knowing, with the buttons that go with it. It is filled in place from the status and made again only when its content changed.

function RtCareBlock(slot) {
    return h('div', { class: 'care', 'data-care': String(slot), hidden: '' });
}

// What the block says and offers: { lines: [{ text, warn }], buttons: [[key, label, hint]] }, or null when there is nothing to say
function RtCareParts(slot) {
    const info = RtPrinterInfo(slot);
    const care = info && info.care;
    if (!care) return null;                                           // an action from before 3.0.0-beta.4 says nothing of this
    const mode = RtModeOf(slot);
    const lines = [], buttons = [];
    const windows = ['windows', 'Use the Windows printer driver', 'Switch this printer to the Windows printer driver, which every printer understands'];
    const check = ['check', care.check.state === 'none' ? 'Check this printer' : 'Check again', 'Sends one short line of text to this printer, and cuts the paper'];
    // An action that knows Letter paper (the status has paperSize) gets the switch that sets it as well: a printer that does not take ESC/POS is an ordinary printer, and 80 and 58 mm are rare for those
    const letterKnown = !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'paperSize');
    const windowsLetter = ['windowsLetter', 'Use the Windows printer driver on Letter paper', 'Switch this printer to the Windows printer driver and to Letter paper (8.5 x 11 in), the size of most printers that do not take ESC/POS'];
    if (care.guard.held) {
        if (care.guard.upload === true) {
            lines.push({ text: care.guard.text || 'An unfinished logo upload is holding this printer. Check the Windows print queue before restarting the printer.', warn: true });
            buttons.push(['clear', 'Clear stuck jobs', 'Requests cancellation of stuck Printer Bot jobs in this Windows print queue.']);
            return { lines, buttons };
        }
        lines.push({ text: care.guard.text || 'A receipt sent to this printer is stuck in its print queue, so it is held back.', warn: true });
        const clearHint = info.sticker?.connection === 'wifi' ? 'Drops the waiting receipts for this Wi-Fi sticker printer.' :
            'Removes stuck Printer Bot receipts from this print queue. Recent receipts and test lines stay.';
        buttons.push(['clear', 'Clear stuck jobs', clearHint], ['again', 'Try again', 'Sends receipts to this printer again without clearing its queue']);
        if (mode === 'escpos') buttons.push(windows);
    } else if (mode === 'escpos') {
        const state = care.check.state;
        if (state === 'sent') {
            lines.push({ text: care.check.text || 'A test line was sent. Did the printer print it?', warn: false });
            buttons.push(['yes', 'Yes, it printed', 'The test line came out of the printer as text'], ['no', 'No', 'Nothing came out, or it came out as strange characters']);
        } else if (state === 'rejected') {
            lines.push({ text: 'You checked this printer and the test line did not print correctly. It does not take ESC/POS commands, so use the Windows printer driver for it.' + (letterKnown ? ' Most printers like that print on Letter paper (8.5 x 11 in), and the first button sets that too.' : ''), warn: true });
            buttons.push(letterKnown ? windowsLetter : windows, check);
        } else if (state === 'stuck') {
            lines.push({ text: care.check.text, warn: true });
            buttons.push(windows, check);
        } else if (state === 'failed') {
            lines.push({ text: care.check.text, warn: true });
            buttons.push(check);
        } else if (state === 'ok') {
            lines.push({ text: 'You checked this printer and the test line printed correctly.', warn: false });
            buttons.push(check);
        } else if (care.kind === 'unlikely') {
            lines.push({ text: `This printer looks like ${care.why || 'a printer that does not take ESC/POS'}. Thermal output sends ESC/POS commands, and most printers of this kind do not understand them. They print pages of strange characters or keep the job stuck, and the receipts behind it wait.`, warn: true });
            buttons.push(windows, check);
        } else {
            lines.push({ text: 'Not sure this printer takes ESC/POS? Check this printer sends one short test line and asks you whether it printed.', warn: false });
            buttons.push(check);
        }
    }
    return lines.length ? { lines, buttons } : null;
}

// The switch to the Windows printer driver is the same edit as choosing it in the list of the printer
// With letter set, the paper goes to Letter (8.5 x 11 in) as well, in the same save. That is the size of the printers that do not take ESC/POS.
function RtUseWindows(slot, letter) {
    RtChooseOutput(slot, 'windows', letter);
}

// Keep a command tied to the printer and the resolved Windows queue on its card.
function RtCareArgs(slot) {
    return { slot, target: RtQueueTarget(slot), queue: RtPrinterInfo(slot)?.name || '' };
}

// The action sends one test line to a printer in 5 seconds and ignores a click that comes sooner, so the button that sent one stays off for that long
const RT_CHECK_HOLD_MS = 5000;
const rtCareReplies = new Map();

function RtSendPrinterCheck(command, args) {
    const { slot, target, queue } = args;
    const id = TkRandomId();
    const pending = { id, target, queue, turn: connectionTurn, error: '' };
    clearTimeout(rtCareReplies.get(slot)?.timer);
    rtCareReplies.set(slot, pending);
    pending.timer = setTimeout(() => RtOnPrinterCheck({ id, ok: false, error: command === 'checkPrinter'
        ? 'No reply to the printer check. The line may still print. Check the queue before trying again.'
        : 'No reply to the answer. Check the printer status before trying again.' }), RT_CHECK_HOLD_MS);
    Send(command, { ...args, id }).then(ok => {
        if (!ok) RtOnPrinterCheck({ id, ok: false, error: 'The dock lost contact during the check. Verify the printer status before trying again.' });
    });
}

function RtOnPrinterCheck(data) {
    for (const [slot, pending] of rtCareReplies) {
        if (pending.id !== data.id || pending.error || typeof data.ok !== 'boolean') continue;
        clearTimeout(pending.timer);
        if (data.ok || pending.turn !== connectionTurn) rtCareReplies.delete(slot);
        else {
            pending.error = str(data.error, 300) || 'The printer check failed.';
            pending.timer = setTimeout(() => {
                if (rtCareReplies.get(slot) === pending) { rtCareReplies.delete(slot); RtRenderCare(); }
            }, 30000);
        }
        RtRenderCare();
        return;
    }
}

function RtCareClick(key, slot, button, shown = RtCareArgs(slot), lineId = RtPrinterInfo(slot)?.care?.check?.id || '') {
    if (!statusSeen || restoreSent) return;
    if (key === 'windows') { RtUseWindows(slot, false); return; }
    if (key === 'windowsLetter') { RtUseWindows(slot, true); return; }
    if (RtQueueChangesPending(key === 'check' ? slot : 0) || JSON.stringify(shown) !== JSON.stringify(RtCareArgs(slot))) return;
    if (button) {
        // Chromium can defer the blur from disabling a button until the next frame.
        if (document.activeElement === button) {
            button.blur();
            RtQueueFocus(button.closest('.care'));
        }
        button.disabled = true;
        setTimeout(() => { button.disabled = false; }, key === 'check' ? RT_CHECK_HOLD_MS : 1500);
    }
    if (key === 'check') {
        // As for Test print, include pending print options with the check.
        // Queue mutations never carry a second copy of a settings patch.
        const unsaved = { ...pendingSettings }, load = { ...SettingsLoad(), ...RtGuardLists(pendingSettings) };
        if (Object.keys(unsaved).length) {
            SaveSettings();
            RtSendPrinterCheck('checkPrinter', { ...shown, settingsJson: JSON.stringify(unsaved), ...load });
        } else RtSendPrinterCheck('checkPrinter', shown);
    }
    else if (key === 'yes' || key === 'no') RtSendPrinterCheck('answerCheck', { ...shown, lineId, printed: key === 'yes' });
    else if (key === 'clear') Send('clearStuckJobs', shown);
    else if (key === 'again') Send('tryAgain', shown);
}

// A queue can empty or become read-only between statuses. Keep the keyboard
// on its explanation or the same printer, never on another destructive action.
function RtQueueFocus(el, control) {
    if (document.activeElement !== document.body) return;
    if (control && !control.disabled) { control.focus(); return; }
    const notice = !el.hidden && el.querySelector('.care-text');
    if (notice) { notice.tabIndex = -1; notice.focus(); return; }
    (el.closest('.printer-card')?.querySelector('.printer-card-toggle') || rt$('printer')).focus();
}

function RtRenderCare() {
    document.querySelectorAll('.care[data-care]').forEach(el => {
        const slot = parseInt(el.getAttribute('data-care'), 10);
        const parts = slot >= 1 ? RtCareParts(slot) : null;
        const shown = parts && RtCareArgs(slot);
        const lineId = RtPrinterInfo(slot)?.care?.check?.id || '';
        const reply = rtCareReplies.get(slot);
        if (shown && reply?.error && reply.turn === connectionTurn && reply.target === shown.target && reply.queue === shown.queue)
            parts.lines.push({ text: reply.error, warn: true });
        const waiting = RtQueueChangesPending();
        const checkWaiting = waiting && RtQueueChangesPending(slot);
        const sig = JSON.stringify([parts, shown, waiting, checkWaiting, lineId]);
        if (el._careSig === sig) return;
        el._careSig = sig;
        const focused = el.contains(document.activeElement) ? document.activeElement : null;
        el.replaceChildren();
        el.hidden = !parts;
        if (!parts) { if (focused) RtQueueFocus(el); return; }
        for (const line of parts.lines) el.append(h('p', { class: 'care-text' + (line.warn ? ' warn' : '') }, line.text));
        let replacement;
        if (parts.buttons.length) {
            const row = h('div', { class: 'care-buttons' });
            for (const [key, label, hint] of parts.buttons) {
                const button = h('button', { type: 'button', class: 'small-button', title: hint, 'data-care-button': key }, label);
                button.disabled = key === 'check' ? checkWaiting : waiting && !key.startsWith('windows');
                button.addEventListener('click', () => RtCareClick(key, slot, button, shown, lineId));
                if (key === focused?.dataset.careButton) replacement = button;
                row.append(button);
            }
            el.append(row);
        }
        if (focused) RtQueueFocus(el, replacement);
    });
}

// ---- Clear print queue (3.0.0-beta.7) -----------------------------------------------------------------------------------------
// One button under each printer that has a Windows print queue (the action says so in care.queue.can). It takes every job out of that queue, also the jobs that other programs sent,
// so it needs two clicks: the first changes the label and waits RT_QUEUE_ARM_MS for the second. What the action did comes back in the status (care.queue.text) and shows for two minutes.

const RT_QUEUE_ARM_MS = 5000;
const RT_QUEUE_BUSY_MS = 1500;
// 3.4.0-beta.1 (outside report GHSA-7j8q): a second click this soon after the first is the rest of a double-click, not an answer to the question, so it is let go. The same holds for
// Discard all (RtOutboxClick) and Remove (RtHead).
const RT_CONFIRM_MIN_MS = 800;
const rtQueueClicks = new Map();                 // printer number -> { armedAt, sentAt, timer }
// The security audit of 13 December 2026 (F3): the action clears a queue (clearQueue) or discards every waiting receipt of a printer (outboxDiscard with all) only on a second message
// that carries the token its first message armed. The first click sends the first message, the action answers { pb: 'confirm', cmd, slot, token } (RtOnConfirm keeps the token here),
// and the second click sends the token back as `confirm`. The two clicks and their times are as before.
// 3.4.0-beta.1 (the comments of GHSA-7j8q): the token comes with `gen`, the fingerprint of what the command would take away, and the second message sends it back. When the
// queue changed between the two clicks the action does nothing and says { pb: 'confirm', cmd, slot, changed: true }: the button gives up its second click and says so for a moment.
const rtConfirmTokens = new Map();               // 'clearQueue:2' -> { token, gen } the action sent for that command and printer
const rtConfirmChanged = new Map();              // 'clearQueue:2' -> when the action said the queue changed between the two clicks
const RT_CONFIRM_COMMANDS = ['clearQueue', 'outboxDiscard'];
const RT_CHANGED_MS = 4000;

function RtOnConfirm(data) {
    const slot = data.slot;
    if (!RT_CONFIRM_COMMANDS.includes(data.cmd) || !Number.isInteger(slot) || slot < 1 ||
        (slot > 100 && !(data.cmd === 'outboxDiscard' && pbStatus?.outbox?.removed.some(r => r.slot === slot)))) return;
    const key = data.cmd + ':' + slot;
    if (data.changed === true) {
        rtConfirmTokens.delete(key);
        rtConfirmChanged.set(key, Date.now());
        if (data.cmd === 'clearQueue') { const c = rtQueueClicks.get(slot); if (c) { c.armedAt = 0; c.sentAt = 0; } }
        else rtOutboxArmed.delete(slot);
        setTimeout(() => { RtRenderQueue(); RtRenderOutbox(); }, RT_CHANGED_MS + 50);
        RtRenderQueue();
        RtRenderOutbox();
        return;
    }
    if (typeof data.token !== 'string' || !/^[0-9a-f]{32}$/.test(data.token)) return;
    const gen = typeof data.gen === 'string' && /^[0-9a-f]{16}$/.test(data.gen) ? data.gen : '';
    rtConfirmTokens.set(key, { token: data.token, gen });
}

// What the second message of a command carries: the token and the fingerprint, used up as they are taken (empty texts when none came: the action then arms again and does nothing)
function RtConfirmArgs(cmd, slot) {
    const key = cmd + ':' + slot;
    const t = rtConfirmTokens.get(key) || { token: '', gen: '' };
    rtConfirmTokens.delete(key);
    return { confirm: t.token, gen: t.gen };
}

// True for a moment after the action said the queue changed between the two clicks of that command and printer
function RtConfirmChangedNow(cmd, slot) {
    return (rtConfirmChanged.get(cmd + ':' + slot) || 0) + RT_CHANGED_MS > Date.now();
}

function RtQueueBlock(slot) {
    return h('div', { class: 'care care-queue', 'data-queue': String(slot), hidden: '' });
}

function RtQueueParts(slot) {
    const info = RtPrinterInfo(slot);
    const q = info && info.care && info.care.queue;
    const mode = RtModeOf(slot);
    // A focused control can keep the local card on the previous mode.
    // Never offer a queue action for a destination now saved as Preview only.
    if (!q || q.can !== true || info.mode === 'png' || (mode !== 'escpos' && mode !== 'windows')) return null;
    const c = rtQueueClicks.get(slot) || { armedAt: 0, sentAt: 0 };
    const now = Date.now();
    const same = c.target === RtQueueTarget(slot) && c.queue === (info.name || '');
    return { text: q.text, warn: q.warn, armed: same && c.armedAt + RT_QUEUE_ARM_MS > now, busy: same && c.sentAt + RT_QUEUE_BUSY_MS > now, changed: RtConfirmChangedNow('clearQueue', slot) };
}

function RtQueueClick(slot, shown = RtCareArgs(slot)) {
    if (RtQueueChangesPending() || JSON.stringify(shown) !== JSON.stringify(RtCareArgs(slot))) return;
    const c = rtQueueClicks.get(slot) || { armedAt: 0, sentAt: 0, timer: 0 };
    rtQueueClicks.set(slot, c);
    const now = Date.now();
    if (c.armedAt && now - c.armedAt < RT_CONFIRM_MIN_MS) return;          // 3.4.0-beta.1: the rest of a double-click
    clearTimeout(c.timer);
    if (c.armedAt + RT_QUEUE_ARM_MS > now && c.target === shown.target && c.queue === shown.queue) {
        c.armedAt = 0;
        c.sentAt = now;
        c.timer = setTimeout(RtRenderQueue, RT_QUEUE_BUSY_MS + 50);
        Send('clearQueue', { ...shown, ...RtConfirmArgs('clearQueue', slot) });
    } else {                                                      // the first click: the button asks again, and the action arms its token (audit F3)
        c.armedAt = now;
        c.target = shown.target;
        c.queue = shown.queue;
        rtConfirmTokens.delete('clearQueue:' + slot);
        rtConfirmChanged.delete('clearQueue:' + slot);
        Send('clearQueue', shown);
        c.timer = setTimeout(RtRenderQueue, RT_QUEUE_ARM_MS + 50);
    }
    RtRenderQueue();
}

function RtRenderQueue() {
    document.querySelectorAll('.care-queue[data-queue]').forEach(el => {
        const slot = parseInt(el.getAttribute('data-queue'), 10);
        const parts = slot >= 1 ? RtQueueParts(slot) : null;
        const shown = parts && RtCareArgs(slot);
        const waiting = RtQueueChangesPending();
        const sig = JSON.stringify([parts, shown, waiting]);
        if (el._queueSig === sig) return;
        el._queueSig = sig;
        const focused = el.contains(document.activeElement) ? document.activeElement : null;
        el.replaceChildren();
        el.hidden = !parts;
        if (!parts) { if (focused) RtQueueFocus(el); return; }
        if (parts.text) el.append(h('p', { class: 'care-text' + (parts.warn ? ' warn' : '') }, parts.text));
        const button = h('button', { type: 'button', class: 'small-button' + (parts.armed ? ' confirming' : ''), 'data-queue-button': 'clear',
            title: 'Takes every job out of the Windows print queue of this printer, also the jobs that other programs sent' }, parts.armed ? 'Delete every job in the queue? Click again' : parts.changed ? 'The queue changed. Nothing was cleared' : 'Clear print queue');
        button.disabled = parts.busy || waiting;
        button.addEventListener('click', () => RtQueueClick(slot, shown));
        el.append(h('div', { class: 'care-buttons' }, button));
        if (focused) RtQueueFocus(el, focused.dataset.queueButton === 'clear' && button);
    });
}

// ---- the print queue (3.3.0-beta.1) -------------------------------------------------------------------------------------------
// A receipt that its printer cannot take waits in Printer Bot's print queue, for as long as it takes, and prints when the printer is back, in order (the action's PbOutboxSend).
// Under each printer this block says how many receipts wait for it and why, and offers what the owner chose: the list (the time, the event and the viewer of each, nothing of the
// message), Discard for one, Discard all (two clicks, as Clear print queue), Move to another printer, and Try again. A receipt that is printing now is not waiting, so a printer
// that prints shows nothing here. The list comes from the action when it is opened (outboxList), and again while it is open when its revision changes. The printers that were
// removed while receipts waited for them get the same block, under the cards.

const RT_OUTBOX_ARM_MS = 5000;
const rtOutboxOpen = new Set();                  // the printers whose list is open
const rtOutboxLists = new Map();                 // printer number -> { items, more, asked }
const rtOutboxArmed = new Map();                 // printer number -> when Discard all was clicked once
const rtOutboxTargets = new Map();
const rtMoveTargets = new Map();
const rtOutboxRefreshTimers = new Map();
const rtOutboxRetries = new Map();
let rtLastRowDiscard = -Infinity;                // a refresh can put a different receipt or printer under the pointer

function RtOutboxClose(slot) {
    clearTimeout(rtOutboxRefreshTimers.get(slot));
    rtOutboxRefreshTimers.delete(slot);
    rtOutboxLists.delete(slot);
    rtOutboxOpen.delete(slot);
}

function RtOutboxForget(slot) {
    RtOutboxClose(slot);
    rtOutboxArmed.delete(slot);
    rtConfirmTokens.delete('outboxDiscard:' + slot);
    rtOutboxRetries.delete(slot);
    rtMoveTargets.delete(rtOutboxTargets.get(slot));
    rtOutboxTargets.delete(slot);
}

function RtOutboxFresh(list, box) {
    return !!box && !!list?.items && list.items.length + list.more === box.waiting &&
        (!box.revision || list.revision === box.revision);
}

function RtOutboxCurrent(slot, parts) {
    const list = rtOutboxLists.get(slot);
    return RtOutboxReady(slot, parts.target) && RtOutboxFresh(list, RtOutboxOf(slot)) &&
        (list.revision ? parts.list.revision === list.revision : JSON.stringify(parts.list.items) === JSON.stringify(list.items));
}

function RtQueueTarget(slot) {
    const c = pbStatus && pbStatus.settings ? RtSavedCard(slot) : null;
    if (c) return (slot === 1 ? 'n1' : c.id || '') + ':' + RtPrinterIdentity(c);
    const removed = pbStatus?.outbox?.removed.find(r => r.slot === slot);
    return removed?.owner ? 'missing:' + removed.owner : '';
}

function RtOutboxReady(slot, target) {
    return !RtQueueChangesPending() && !!target && target === RtQueueTarget(slot);
}

function RtOnOutboxChanged(slot, data = {}) {
    if (!Number.isInteger(slot) || slot < 1 || !RtOutboxOf(slot)) return;
    if (data.target && data.target !== RtQueueTarget(slot)) return;
    rtOutboxArmed.delete(slot);
    rtConfirmChanged.set((data.discardFailed === true ? 'discardFailed:' : 'outboxChanged:') + slot, Date.now());
    rtOutboxLists.delete(slot);
    if (rtOutboxOpen.has(slot)) RtOutboxAsk(slot);
    RtRenderOutbox();
    setTimeout(RtRenderOutbox, RT_CHANGED_MS + 50);
}

function RtOutboxBlock(slot) {
    return h('div', { class: 'care care-outbox', 'data-outbox': String(slot), hidden: '' });
}

function RtOutboxOf(slot) {
    const info = RtPrinterInfo(slot);
    if (info) return info.outbox;
    const removed = pbStatus && pbStatus.outbox ? pbStatus.outbox.removed.find(r => r.slot === slot) : null;
    return removed ? removed.outbox : null;
}

// How long ago, in words: 3 minutes, 2 hours, 5 days
function RtOutboxAge(sec) {
    if (sec < 120) return `${Math.max(1, Math.round(sec))} seconds`;
    if (sec < 7200) return `${Math.round(sec / 60)} minutes`;
    if (sec < 172800) return `${Math.round(sec / 3600)} hours`;
    return `${Math.round(sec / 86400)} days`;
}

// What the block says and offers, or null when nothing waits for the printer
function RtOutboxParts(slot, removed) {
    const box = RtOutboxOf(slot);
    if (!box) return null;
    const failure = RtConfirmChangedNow('discardFailed', slot) ? 'Discard could not be confirmed. Check the printer and its Windows queue. Output may still print.' : '';
    if (box.waiting <= 0 || (box.waiting - box.sent <= 0 && !box.hold)) {
        const text = [failure, box.finishNotice].filter(Boolean).join(' ');
        return text ? { text, noticeOnly: true } : null;
    }
    const n = box.waiting;
    const old = removed && pbStatus.outbox.removed.find(r => r.slot === slot);
    // Direct printing can report a fallback for printer 1. Waiting receipts stay with its named queue.
    const primary = pbStatus.settings;
    const pinned = primary.printer && primary.mode !== 'png' && !RtPickWifi(primary) ? primary.printer : '';
    let text = (removed ? `The original destination${old?.original ? ' of printer ' + old.original : ''} is unavailable. ` : '') +
        (n === 1 ? '1 receipt waits for ' : `${n} receipts wait for `) + (removed ? 'it' : 'this printer') + ' in the print queue';
    if (box.sent > 0) text += n === 1 ? ' (in its Windows queue now)' : ` (${box.sent} of them in its Windows queue now)`;
    if (box.oldestSec >= 60) text += `, the oldest for ${RtOutboxAge(box.oldestSec)}`;
    text += '.';
    if (slot === 1 && pinned && RtPrinterName(1) && RtPrinterName(1).toLowerCase() !== pinned.toLowerCase())
        text += ` Queued receipts stay with ${pinned}.`;
    const guard = !removed && RtPrinterInfo(slot)?.care?.guard;
    const uploadHeld = !!guard?.held && guard.upload === true;
    if (box.stopped > 0 && !uploadHeld) text += removed ? ' Check the original printer before discarding stopped receipts. Restore its settings to retry them.' :
        box.stopped === 1 ? ' 1 of them waits for you: try it again or discard it.' : ` ${box.stopped} of them wait for you: try them again or discard them.`;
    if (failure) text += ' ' + failure;
    if (RtConfirmChangedNow('outboxChanged', slot)) text += ' The printer or waiting receipts changed. New arrivals stay here. Check the list before trying again.';
    const target = RtQueueTarget(slot);
    if (rtOutboxTargets.get(slot) !== target) {
        RtOutboxForget(slot);
        rtOutboxTargets.set(slot, target);
    }
    const armed = (rtOutboxArmed.get(slot) || 0) + RT_OUTBOX_ARM_MS > Date.now();
    const cached = rtOutboxLists.get(slot);
    const list = RtOutboxFresh(cached, box) ? cached : null;
    const choices = [];
    if (rtOutboxOpen.has(slot)) for (let s = 1; s <= 1 + (working?.extras.length || 0); s++) {
        if (s !== slot) choices.push({ slot: s, label: s === 1 && pinned ? '1: ' + pinned : RtPickLabel(s), target: RtQueueTarget(s) });
    }
    const retrying = rtOutboxRetries.get(slot) > Date.now();
    const hold = uploadHeld ? guard.text || 'An unfinished logo upload is holding this printer.' :
        removed && /try (?:it |them )?again|retry/i.test(box.hold) ? 'Check the original printer before discarding receipts. Restore it to resume printing.' : box.hold;
    return { target, choices, blocked: !RtOutboxReady(slot, target), retrying, uploadHeld, text, hold, finishNotice: box.finishNotice, open: rtOutboxOpen.has(slot), armed, changed: RtConfirmChangedNow('outboxDiscard', slot), n, removed: !!removed, list };
}

function RtOutboxAsk(slot) {
    if (RtQueueChangesPending()) return;
    rtOutboxLists.set(slot, { asked: Date.now(), requested: RtOutboxOf(slot) });
    Send('outboxList', { slot, target: RtQueueTarget(slot) });
}

function RtOutboxClick(key, slot, button, target = RtQueueTarget(slot)) {
    if (!RtOutboxReady(slot, target)) return;
    if (key === 'all' && Date.now() - (rtOutboxArmed.get(slot) || 0) < RT_CONFIRM_MIN_MS) return;   // 3.4.0-beta.1: the rest of a double-click (before the button goes off, so a later click still counts)
    if (key === 'list') {
        if (rtOutboxOpen.has(slot)) RtOutboxClose(slot);
        else { rtOutboxOpen.add(slot); RtOutboxAsk(slot); }
    } else if (key === 'again') {
        if (rtOutboxRetries.get(slot) > Date.now()) return;
        rtOutboxRetries.set(slot, Date.now() + RT_CONFIRM_MIN_MS);
        setTimeout(RtRenderOutbox, RT_CONFIRM_MIN_MS + 50);
        Send('outboxRetry', { slot, target });
    } else if (key === 'all') {
        const now = Date.now();
        if ((rtOutboxArmed.get(slot) || 0) + RT_OUTBOX_ARM_MS > now) {                // the second click: every receipt that waits for the printer is discarded
            if (rtOutboxRetries.get(slot) > now) return;
            rtOutboxArmed.delete(slot);
            Send('outboxDiscard', Object.assign({ slot, target, all: true }, RtConfirmArgs('outboxDiscard', slot)));
        } else {                                                                      // the first click: the button asks again, and the action arms its token (audit F3)
            rtOutboxArmed.set(slot, now);
            rtConfirmTokens.delete('outboxDiscard:' + slot);
            rtConfirmChanged.delete('outboxDiscard:' + slot);
            Send('outboxDiscard', { slot, target, all: true });
            setTimeout(RtRenderOutbox, RT_OUTBOX_ARM_MS + 50);
        }
    }
    RtRenderOutbox();
    // Disabling a focused button blurs it. Let the replacement inherit focus first.
    if (button) { button.disabled = true; setTimeout(() => { button.disabled = false; }, 1500); }
}

// The action's answer to outboxList: the receipts that wait for one printer
function RtOnOutboxList(data) {
    const slot = Math.round(num(data.slot));
    if (slot < 1 || !rtOutboxOpen.has(slot) || (data.target && data.target !== RtQueueTarget(slot))) return;
    const items = Array.isArray(data.items) ? data.items.slice(0, 500).filter(isObj).map(x => ({
        id: /^[0-9a-f]{32}$/.test(str(x.id, 40)) ? str(x.id, 40) : '', i: Math.max(0, Math.round(num(x.i))), at: str(x.at, 40), source: str(x.source, 64), who: str(x.who, 64),
        state: str(x.state, 20), stopped: x.stopped === true, aside: x.aside === true, note: str(x.note, 300),
        moveTo: Array.isArray(x.moveTo) ? x.moveTo.slice(0, RT_MAX_LIMITS.printers).filter(Number.isInteger) : null,
        uncertain: x.uncertain === true, cancelling: x.cancelling === true,
    })).filter(x => x.id) : [];
    const list = rtOutboxLists.get(slot) || { asked: 0 };
    const box = RtOutboxOf(slot);
    const revision = str(data.revision, 16);
    if (box?.revision && revision !== box.revision) {
        if (!RtOutboxFresh(list, box)) RtRenderOutbox();
        return;
    }
    rtOutboxLists.set(slot, { items, more: Math.max(0, Math.round(num(data.more))), revision, asked: list.asked, box: box?.revision ? null : box });
    RtRenderOutbox();
}

function RtOutboxRow(slot, x, parts) {
    const when = new Date(x.at);
    const state = x.cancelling ? 'cancellation pending in Windows' : x.state === 'sent' ? 'in its Windows queue now' :
        x.state === 'printer' ? 'with the printer already, may still print' :
        x.uncertain && (parts.removed || !x.stopped) ? 'may have printed, check the original printer' :
        x.stopped ? (x.aside ? 'set aside' : 'waits for you') + (x.note && !parts.removed ? ': ' + x.note : '') :
        x.state === 'draw' ? 'to be drawn' : 'waiting';
    const discard = h('button', { type: 'button', class: 'small-button', 'data-outbox-item': x.id + '.' + x.i, title: 'Removes this receipt from the list and requests cancellation in Windows. Output already sent may still print.' }, 'Discard');
    discard.disabled = parts.blocked || parts.retrying || x.cancelling;
    discard.addEventListener('click', () => {
        const now = Date.now();
        if (x.cancelling || rtOutboxRetries.get(slot) > now || now - rtLastRowDiscard < RT_CONFIRM_MIN_MS || !RtOutboxCurrent(slot, parts)) return;
        rtLastRowDiscard = now;
        if (document.activeElement === discard) discard.closest('.care').querySelector('[data-outbox-button="list"]').focus();
        discard.disabled = true;
        setTimeout(() => { if (RtOutboxCurrent(slot, parts)) discard.disabled = false; }, 1500);
        Send('outboxDiscard', { slot, target: parts.target, items: JSON.stringify([{ id: x.id, i: x.i }]) });
    });
    return h('li', { class: 'outbox-item' + (x.stopped ? ' warn' : '') },
        h('span', { class: 'outbox-when' }, isNaN(when.getTime()) ? '' : when.toLocaleString()), ' ',
        h('span', { class: 'outbox-what' }, x.source), x.who ? h('span', { class: 'outbox-who' }, ' from ' + x.who) : null, ' ',
        h('span', { class: 'outbox-state muted' }, `(${state})`), ' ', discard);
}

function RtCanMove(x, to) {
    return (x.state === 'draw' || x.state === 'waiting') && !x.uncertain && (!x.moveTo || x.moveTo.includes(to));
}

// Only displayed receipts that the chosen printer can take are named.
function RtOutboxMove(slot, select, button, parts) {
    const to = parseInt(select.value, 10);
    const list = parts.list;
    const toTarget = parts.choices.find(c => c.slot === to)?.target;
    if (!RtOutboxReady(to, toTarget) || !list || !RtOutboxCurrent(slot, parts)) return;
    const items = list.items.filter(x => RtCanMove(x, to)).map(x => ({ id: x.id, i: x.i }));
    if (!items.length) return;
    if (document.activeElement === button) select.focus();
    button.disabled = true;
    setTimeout(() => { button.disabled = false; }, 1500);
    Send('outboxMove', { slot, target: parts.target, items: JSON.stringify(items), to, toTarget, ...(list.revision ? { revision: list.revision } : {}) });
}

// Match a receipt by identity, never its position in a changing queue.
function RtRestoreOutboxFocus(el, previous, sameQueue = true) {
    if (!previous || document.activeElement !== document.body) return;
    const item = previous.dataset.outboxItem, action = previous.dataset.outboxButton;
    const next = sameQueue && el.querySelector(item ? `[data-outbox-item="${item}"]` :
        action ? `[data-outbox-button="${action}"]` : '.outbox-move-to');
    const control = next && !next.disabled ? next : el.querySelector('[data-outbox-button="list"]:enabled');
    RtQueueFocus(el, control);
}

function RtOutboxFill(el, slot, parts) {
    const focused = el.contains(document.activeElement) ? document.activeElement : null;
    const sameQueue = el._outboxTarget === parts?.target;
    el._outboxTarget = parts?.target;
    el.replaceChildren();
    el.hidden = !parts;
    if (!parts) { if (focused) RtQueueFocus(el); return; }
    el.append(h('p', { class: 'care-text warn' }, parts.text));
    if (parts.noticeOnly) { if (focused) RtQueueFocus(el); return; }
    if (parts.finishNotice) el.append(h('p', { class: 'care-text' }, parts.finishNotice));
    if (parts.hold) el.append(h('p', { class: 'care-text' }, parts.hold));
    const row = h('div', { class: 'care-buttons' });
    const buttons = [['list', parts.open ? 'Hide the receipts' : 'Show the receipts', 'The receipts that wait for this printer: when each came, the event and the viewer']];
    if (!parts.removed && !parts.uploadHeld) buttons.push(['again', 'Try again', 'Tries this printer at once, and sends again a receipt that waits for you']);
    buttons.push(['all', parts.armed ? `Discard all ${parts.n}? Click again` : parts.changed ? 'The queue changed. Nothing was discarded' : 'Discard all', 'Removes waiting receipts and requests cancellation in Windows. Output already sent may still print.']);
    for (const [key, label, hint] of buttons) {
        const button = h('button', { type: 'button', class: 'small-button' + (key === 'all' && parts.armed ? ' confirming' : ''), title: hint, 'data-outbox-button': key }, label);
        button.disabled = parts.blocked || (parts.retrying && (key === 'again' || (key === 'all' && parts.armed)));
        button.addEventListener('click', () => RtOutboxClick(key, slot, button, parts.target));
        row.append(button);
    }
    el.append(row);
    if (parts.open && !parts.list) el.append(h('p', { class: 'care-text muted' }, 'Refreshing the receipt list\u2026'));
    if (parts.list) {
        const ul = h('ul', { class: 'outbox-list' });
        for (const x of parts.list.items) ul.append(RtOutboxRow(slot, x, parts));
        el.append(ul);
        if (parts.list.more > 0) el.append(h('p', { class: 'care-text muted' }, `And ${parts.list.more} more.`));
        const others = parts.choices.filter(c => parts.list.items.some(x => RtCanMove(x, c.slot)));
        if (others.length) {
            const select = h('select', { class: 'outbox-move-to', 'aria-label': 'The printer to move them to' }, ...others.map(c => h('option', { value: String(c.slot) }, c.label)));
            const move = h('button', { type: 'button', class: 'small-button', 'data-outbox-button': 'move', title: 'Sends these receipts to the printer chosen instead. One that it does not print the same way is drawn again for it.' }, 'Move them');
            const wanted = rtMoveTargets.get(parts.target);
            if (wanted) select.value = String(others.find(c => c.target === wanted)?.slot || '');
            else rtMoveTargets.set(parts.target, others[0].target);
            select.disabled = parts.blocked;
            const summary = h('span', { class: 'muted' });
            const describe = () => {
                const count = parts.list.items.filter(x => RtCanMove(x, Number(select.value))).length;
                summary.textContent = select.value && count !== parts.n ? `Move ${count} of ${parts.n} to ` : 'Move them to ';
                move.disabled = parts.blocked || !select.value || !count;
            };
            describe();
            select.addEventListener('change', () => {
                rtMoveTargets.set(parts.target, others.find(c => c.slot === Number(select.value))?.target);
                describe();
            });
            move.addEventListener('click', () => RtOutboxMove(slot, select, move, parts));
            el.append(h('div', { class: 'care-buttons outbox-move' }, summary, select, move));
        } else if (parts.choices.length) {
            el.append(h('p', { class: 'care-text muted' }, 'None of the listed receipts can move to another available printer.'));
        }
    }
    RtRestoreOutboxFocus(el, focused, sameQueue);
}

function RtRenderOutbox() {
    // A removed printer can disappear without its card ever being built.
    for (const slot of rtOutboxTargets.keys()) {
        const box = RtOutboxOf(slot);
        if (!box || box.waiting <= 0 || (box.waiting <= box.sent && !box.hold)) RtOutboxForget(slot);
    }
    document.querySelectorAll('.care-outbox[data-outbox]').forEach(el => {
        const slot = parseInt(el.getAttribute('data-outbox'), 10);
        const parts = slot >= 1 ? RtOutboxParts(slot, false) : null;
        RtOutboxRefresh(slot, parts);
        const sig = JSON.stringify(parts);
        if (el._outboxSig === sig) return;
        el._outboxSig = sig;
        RtOutboxFill(el, slot, parts);
    });
    // the printers that were removed while receipts waited for them
    const holder = rt$('outbox-removed');
    if (!holder) return;
    const removed = pbStatus && pbStatus.outbox ? pbStatus.outbox.removed : [];
    const blocks = removed.map(r => ({ slot: r.slot, parts: RtOutboxParts(r.slot, true) })).filter(b => b.parts);
    for (const b of blocks) RtOutboxRefresh(b.slot, b.parts);
    const prior = pbStatus?.outbox?.priorFinishes || [];
    const sig = JSON.stringify([blocks, prior]);
    if (holder._outboxSig === sig) return;
    holder._outboxSig = sig;
    const focused = holder.contains(document.activeElement) ? document.activeElement : null;
    const target = focused?.closest('.care-outbox-removed')?._outboxTarget;
    holder.replaceChildren();
    holder.hidden = blocks.length === 0 && prior.length === 0;
    for (const note of prior) holder.append(h('p', { class: 'care-text warn' }, 'Previous printer setup. ' + note));
    for (const b of blocks) {
        const el = h('div', { class: 'care care-outbox-removed' });
        RtOutboxFill(el, b.slot, b.parts);
        holder.append(el);
        if (target && target === b.parts.target) RtRestoreOutboxFocus(el, focused);
    }
    if (focused && document.activeElement === document.body) {
        const fallback = holder.querySelector('[data-outbox-button="list"]:enabled') ||
            document.querySelector('.printer-card:not([hidden]) .printer-card-toggle') || rt$('printer');
        fallback.focus();
    }
}

// An open list can change while its count stays the same.
function RtOutboxRefresh(slot, parts) {
    if (!parts || !parts.open || parts.blocked) return;
    const list = rtOutboxLists.get(slot);
    const box = RtOutboxOf(slot);
    if (RtOutboxFresh(list, box) && (box.revision || list.box === box)) return;
    // The request for this exact status is already on its way. A newer status
    // during the cooldown gets a timer even if no further status arrives.
    if (list?.requested === box && Date.now() - list.asked < 1000) return;
    const delay = list ? list.asked + 1000 - Date.now() : 0;
    if (delay <= 0) {
        clearTimeout(rtOutboxRefreshTimers.get(slot));
        rtOutboxRefreshTimers.delete(slot);
        RtOutboxAsk(slot);
    } else if (!rtOutboxRefreshTimers.has(slot)) {
        rtOutboxRefreshTimers.set(slot, setTimeout(() => {
            rtOutboxRefreshTimers.delete(slot);
            if (!rtOutboxOpen.has(slot) || !RtOutboxReady(slot, parts.target)) return;
            RtOutboxRefresh(slot, RtOutboxParts(slot, parts.removed));
        }, delay));
    }
}

function RtNewPrinterId(extras) {
    let id;
    do {
        id = 'p' + Math.random().toString(36).slice(2, 17);
    } while (!RtLogoValidId(id) || extras.some(p => p.id === id));
    return id;
}

function RtAddPrinter() {
    if (!working || working.extras.length >= RtLimits().printers - 1) return;
    const base = pbStatus && isObj(pbStatus.settings) ? pbStatus.settings : {};
    RtSetOpen(2 + working.extras.length, true);                   // the new printer opens, so the person can set it up
    // It takes the paper, the output and the switches of printer 1, except Allow YouTube High Roller prints (3.0.2): that one starts off on every new printer (RtCleanExtra)
    RtEdit(w => w.extras.push(RtCleanExtra({
        id: RtNewPrinterId(w.extras),
        printer: '', paperWidthMm: base.paperWidthMm, paperSize: base.paperSize, mode: base.mode, printProfile: base.printProfile, letterLayout: base.letterLayout, letterImageFit: base.letterImageFit, allowHighRoller: base.allowHighRoller, allowImages: base.allowImages,
        dither: base.dither, cut: base.cut, feedDots: base.feedDots,
        vcConnection: base.vcConnection, vcTapeMm: base.vcTapeMm, vcQuality: base.vcQuality, vcCut: base.vcCut, vcMaxMm: base.vcMaxMm,      // 3.2.0: the sticker settings too, but not the address: two printers never share one
    })), true);
}

function RtRemoveKey(slot) {
    const p = working.extras[slot - 2];
    return p ? JSON.stringify([p.id, p.printer, p.vcAddress]) : '';
}

// A slot renumbering keeps the same printer. Only a change of destination resets its overrides.
function RtAssignPrinter(rule, to) {
    if (rule && rule.to !== to) Object.assign(rule, { to, paperSize: '', paperTray: '' });
}

function RtRemovePrinter(slot, expected = RtRemoveKey(slot)) {
    if (!expected || expected !== RtRemoveKey(slot) || restoreSent) return;
    RtEdit(w => {
        RtShiftOpen(slot);
        w.extras.splice(slot - 2, 1);
        if (w.extras.length === 0) {
            w.routing.routeAllElse = 1;
            w.routing.rules = w.routing.rules.filter(RtRuleKindName);
            for (const r of w.routing.rules) {
                RtAssignPrinter(r, 1);
                RtAssignPrinter(r.good, 1);
            }
            return;
        }
        w.routing.rules = w.routing.rules.filter(r => r.to !== slot).map(r => Object.assign({}, r, { to: r.to > slot ? r.to - 1 : r.to,
            good: r.good && r.good.to !== slot ? Object.assign({}, r.good, { to: r.good.to > slot ? r.good.to - 1 : r.good.to }) : undefined }));     // 3.2.0-beta.5: that version names its printer
        const rest = w.routing.routeAllElse;
        w.routing.routeAllElse = rest === slot ? 1 : rest > slot ? rest - 1 : rest;
    }, true);
}

// 3.2.0-beta.5: a new rule goes to the end of the list (above the rule for everything else) with no printer until one is chosen (the owner's choice), so it routes nothing until then
function RtAddRule() {
    const limits = RtLimits();
    if (working.routing.rules.length >= limits.rules) return;
    RtEdit(w => w.routing.rules.push({ to: 0, trigger: '', when: [] }), true);
}

// ---- the order of the rules (3.2.0-beta.4; 3.2.0-beta.5: one list) ------------------------------------------------------------------------------
// The action reads the rules in the order of the list. From 3.2.0-beta.5 they are one list for every printer, the rules section, and the first rule an event passes decides its
// printer, its paper and its tray, unless the switch Do not stop at first match is on (Routing.Route, stopAtFirstMatch). A rule moves anywhere in the list: dragged by its handle,
// or with Up and Down while its handle has the focus. The rule for everything else is always the last: it is not in the list, and it does not move. The whole list is saved,
// as for every other edit.

// Moves rule `ri` (its place in the list, 0 is the first) to place `at`. Its handle has the focus afterwards.
function RtMoveRule(ri, at) {
    if (!working.routing.rules[ri] || at < 0 || at >= working.routing.rules.length || at === ri) return;
    RtEdit(w => { w.routing.rules.splice(at, 0, w.routing.rules.splice(ri, 1)[0]); }, true);
    const again = document.querySelector(`#printers-multi [data-k="mv${at}"]`);
    if (again) { RtSetRulesOpen(true); again.focus(); }
}

// The handle of a rule. Up and Down move the rule one place. A drag (the pointer moved a few pixels with the button down) moves the rule with the pointer inside the list of
// the rules, which it cannot leave; the other rules make room for it, and the rule takes the place where it is let go. Escape puts everything back as it was, and so does a
// list that changed meanwhile.
function RtHookMove(handle, el, ri) {
    handle.addEventListener('keydown', (ev) => {
        if (handle.isConnected === false) return;
        if (ev.key === 'Escape' && rtDrag) { ev.preventDefault(); RtDragEnd(false); return; }
        if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
        ev.preventDefault();                                              // the arrows move the rule, not the page
        const rule = working.routing.rules[ri];
        if (rtDrag || !rule) return;
        RtMoveRule(ri, ri + (ev.key === 'ArrowUp' ? -1 : 1));
    });
    handle.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || rtDrag || !el.parentElement || !working.routing.rules[ri]) return;
        ev.preventDefault();                                              // no text is selected while the pointer moves
        handle.focus();                                                   // a status does not build the card again while its handle has the focus (PrintersRender)
        const list = el.parentElement, scroller = rt$('content');
        const box = (e) => e.getBoundingClientRect();
        rtDrag = {
            el, list, handle, ri, pointer: ev.pointerId, y0: ev.clientY, y: ev.clientY, scroller, top0: scroller ? scroller.scrollTop : 0, moving: false, at: -1, frame: 0,
            rules: JSON.stringify(working.routing.rules), me: box(el), area: box(list), gap: parseFloat(getComputedStyle(list).rowGap) || 0,
            others: Array.from(list.children).filter(e => e !== el).map(e => ({ e, r: box(e) })),
        };
        rtDrag.from = rtDrag.others.filter(o => o.r.top < rtDrag.me.top).length;
        try { handle.setPointerCapture(ev.pointerId); } catch (e) { /* the moves still reach the page */ }
    });
}

// The pointer moved during a drag. The places are measured once, when the drag starts (in the coordinates of that moment; a scroll of the page since then is added).
function RtDragMove() {
    const d = rtDrag;
    if (!d.el.isConnected) { RtDragEnd(false); return; }
    if (!d.moving) {
        if (Math.abs(d.y - d.y0) < 4) return;                             // a click on the handle moves nothing
        d.moving = true;
        d.el.classList.add('dragging');
        d.list.classList.add('sorting');
    }
    const scrolled = (d.scroller ? d.scroller.scrollTop : 0) - d.top0;
    const t = Math.min(d.area.bottom - d.me.bottom, Math.max(d.area.top - d.me.top, d.y - d.y0 + scrolled));      // inside the list of the rules
    d.el.style.transform = `translateY(${t}px)`;
    // Its place: after the rules before it whose middle its top has not gone above, and after the rules after it whose middle its bottom has gone below. Its edges, not its middle,
    // so that a tall rule reaches the first and the last place of a list of short ones (the list holds it, and its edges reach the ends of the list)
    const top = d.me.top + t, bottom = d.me.bottom + t;
    const at = d.others.filter((o, k) => k < d.from ? top >= (o.r.top + o.r.bottom) / 2 : bottom > (o.r.top + o.r.bottom) / 2).length;
    const room = d.me.height + d.gap;
    d.others.forEach((o, k) => {
        const shift = k >= at && k < d.from ? room : k >= d.from && k < at ? -room : 0;  // the rules it passed move to the place it left
        o.e.style.transform = shift ? `translateY(${shift}px)` : '';
    });
    d.at = at;
    RtDragScroll();
}

// Near the top or the bottom of the dock the page scrolls while the pointer stays there, so a rule can reach a place that is out of sight
function RtDragScroll() {
    const d = rtDrag;
    if (!d || !d.moving || !d.scroller || d.frame) return;
    const r = d.scroller.getBoundingClientRect();
    const step = d.y < r.top + 40 ? -12 : d.y > r.bottom - 40 ? 12 : 0;
    if (!step) return;
    d.frame = requestAnimationFrame(() => {
        d.frame = 0;
        if (rtDrag !== d) return;
        const before = d.scroller.scrollTop;
        d.scroller.scrollTop += step;
        if (d.scroller.scrollTop !== before) RtDragMove();
    });
}

// The end of a drag: let go (drop) or put back (Escape, a cancelled pointer, a card that was built again, a list that changed)
function RtDragEnd(drop) {
    const d = rtDrag;
    if (!d) return;
    rtDrag = null;
    if (d.frame) cancelAnimationFrame(d.frame);
    d.list.classList.remove('sorting');
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    for (const o of d.others) o.e.style.transform = '';
    try { if (d.handle.hasPointerCapture(d.pointer)) d.handle.releasePointerCapture(d.pointer); } catch (e) { /* gone with its card */ }
    if (drop && d.moving && d.at >= 0 && d.at !== d.from && d.el.isConnected && JSON.stringify(working.routing.rules) === d.rules) RtMoveRule(d.ri, d.at);
}

function RtNewCondition(rule) {
    const fields = RtFieldsOf(rule.trigger);
    const first = fields.length ? fields[0] : null;
    const kind = first ? first.type : 'text';
    return { field: first ? first.name : '', op: RtDefaultOp(kind), value: '' };
}

function RtChangeTrigger(rule, trigger) {
    rule.trigger = trigger;
    if (RT_FAMILIES.has(trigger)) { rule.when = []; return; }            // a family has no parameters in common, so it has no conditions
    rule.when = rule.when.filter(c => c.custom || RtFieldInfo(trigger, c.field));
    // A shared name can change type (Twitch subscription tier -> Super Chat tier).
    // Start a fresh comparison, keeping the last complete rule until it is filled in.
    for (const c of rule.when) if (!c.custom && !RtConditionInfo(rule, c)) RtChangeField(rule, c, c.field);
}

function RtChangeField(rule, cond, name) {
    if (name === RT_OTHER) { cond.custom = true; cond.field = ''; cond.op = RT_OP_KIND[cond.op] ? cond.op : 'is'; return; }
    cond.custom = false;
    cond.field = name;
    const info = RtFieldInfo(rule.trigger, name);
    const kind = info ? info.type : 'text';
    if (RT_OP_KIND[cond.op] !== kind) cond.op = RtDefaultOp(kind);
    // 3.4.0-beta.5 (the owner's card, two lists: Free print, then the kind): a Free print the streamer picks is always an exact match
    if (info && info.exact) cond.op = 'is';
    cond.value = '';
}

function RtChangeKind(cond, kind) {
    if (RT_OP_KIND[cond.op] !== kind) { cond.op = RtDefaultOp(kind); cond.value = ''; }
}

// The controls below name their rule and condition by number (ri, ci) and their printer by number (slot), and look the object up in the working copy
// when they are used. The working copy is replaced whenever the action's settings are taken, and a card that was not built again must still edit the new one.
const RtRuleAt = (w, ri) => w.routing.rules[ri];
const RtCondAt = (w, ri, ci) => w.routing.rules[ri] ? w.routing.rules[ri].when[ci] : undefined;
const RtExtraAt = (w, slot) => w.extras[slot - 2];


// ---- building the cards -------------------------------------------------------------------------------------------------------

function RtChoiceValue(info, cond) {
    return info && info.factor && cond.value !== '' && isFinite(Number(cond.value)) ? String(Number(cond.value) / info.factor) : cond.value;
}

function RtBuildCondition(ri, ci) {
    const rule = working.routing.rules[ri];
    const cond = rule.when[ci];
    const info = RtConditionInfo(rule, cond);
    const custom = !info;
    const kind = RtKindOf(rule, cond);
    const key = `c${ri}-${ci}`;
    const el = h('div', { class: 'cond' });
    // A change event can follow the input event that rebuilt a stale row.
    const edit = (change, rebuild, typedKey = 'value') => el.isConnected !== false && RtEdit(w => {
        const c = RtCondAt(w, ri, ci);
        if (c) change(c, RtRuleAt(w, ri));
    }, rebuild, false, rebuild ? null : { ri, ci, key: typedKey });

    // the parameter
    const groups = [];
    for (const f of RtFieldsOf(rule.trigger)) {
        let g = groups.find(x => x.label === f.group);
        if (!g) { g = { label: f.group, items: [] }; groups.push(g); }
        g.items.push([f.name, f.plain ? f.label : `${f.label} (${f.name})`]);           // 3.4.0-beta.5: Free print shows no parameter name
    }
    groups.push({ label: 'Not in the list', items: [[RT_OTHER, 'Other parameter...']] });
    const field = RtFocus(RtSelect(groups, custom ? RT_OTHER : cond.field, { class: 'cond-field', 'aria-label': 'Parameter' }), key + 'f');
    field.addEventListener('change', () => edit((c, r) => RtChangeField(r, c, field.value), true));
    el.append(field);

    if (custom) {
        const name = RtFocus(h('input', { type: 'text', class: 'cond-name', maxlength: '64', placeholder: 'Variable name', 'aria-label': 'Variable name', spellcheck: 'false' }), key + 'n');
        name.value = cond.field;
        name.addEventListener('input', () => edit(c => { c.field = name.value.trim(); }, false, 'field'));
        name.addEventListener('change', () => edit(c => { c.field = name.value.trim(); }, false, 'field'));
        const type = RtFocus(RtSelect([['number', 'a number'], ['text', 'text'], ['flag', 'yes or no']], kind, { class: 'cond-kind', 'aria-label': 'Kind of value' }), key + 'k');
        type.addEventListener('change', () => edit(c => RtChangeKind(c, type.value), true));
        el.append(name, type);
    }

    // the test
    // 3.4.0-beta.5: Free print offers the test "is" only. A rule saved before with another test (beta.4, Other parameter...) keeps it and shows it, the page never rewrites it
    const ops = info && info.exact && !custom ? ROUTE_CATALOG.operators[kind].filter(p => p[0] === 'is' || p[0] === cond.op) : ROUTE_CATALOG.operators[kind];
    const op = RtFocus(RtSelect(ops.map(p => [p[0], RtOpMenuText(p)]), ops.some(p => p[0] === cond.op) ? cond.op : ops[0][0], { class: 'cond-op', 'aria-label': 'Test' }), key + 'o');
    op.addEventListener('change', () => edit(c => { c.op = op.value; if (!RtNeedsValue(c.op)) c.value = ''; }, true));
    el.append(op);

    // the value
    if (RtNeedsValue(cond.op)) {
        const limits = RtLimits();
        let value;
        if (info && info.choices) {
            const list = info.choices.map(c => [c[0], c[1]]);
            if (cond.value !== '' && !info.choices.some(c => c[0] === cond.value)) list.push([cond.value, cond.value]);
            value = RtFocus(RtSelect([['', 'Choose...']].concat(list), cond.value, { class: 'cond-value', 'aria-label': 'Value' }), key + 'v');
            value.addEventListener('change', () => edit(c => { c.value = value.value; }, true));
        } else if (kind === 'number') {
            value = RtFocus(h('input', { type: 'number', class: 'cond-value', step: 'any', 'aria-label': 'Value', placeholder: 'Number' }), key + 'v');
            value.value = RtChoiceValue(info, cond);
            const factor = info && info.factor ? info.factor : 1;
            const put = (c) => { const v = value.value.trim(); c.value = v === '' || !isFinite(Number(v)) ? '' : String(Math.round(Number(v) * factor * 1e6) / 1e6); };      // (the rounding only removes the dust of a sum such as 0.1 * 1000000)
            value.addEventListener('input', () => edit(put, false));
            value.addEventListener('change', () => edit(put, false));
        } else {
            // 3.4.0-beta.1 (outside report GHSA-mj2f, the owner: raw OR cleaned): the test reads the text as Streamer.bot sends it and as the receipt can show it (PbRouting.PassesText)
            value = RtFocus(h('input', { type: 'text', class: 'cond-value', maxlength: String(limits.valueChars), 'aria-label': 'Value', placeholder: 'Text',
                title: 'Rules check the original text and the words a receipt can show, ignoring markup and invisible characters and reading full-width letters as plain ones. They also check some look-alikes, including Greek and Cyrillic forms of capital I. Other spellings can still slip through.' }), key + 'v');
            value.value = cond.value;
            value.addEventListener('input', () => edit(c => { c.value = value.value; }, false));
            value.addEventListener('change', () => edit(c => { c.value = value.value.trim(); }, false));
        }
        el.append(value);
    }

    const remove = RtFocus(h('button', { type: 'button', class: 'icon-small cond-remove', 'aria-label': 'Remove this condition', title: 'Remove this condition' }, '\xD7'), key + 'x');
    remove.addEventListener('click', () => edit((c, r) => r.when.splice(ci, 1), true));
    el.append(remove);
    return el;
}

function RtBuildRule(ri) {
    const rule = working.routing.rules[ri];
    const limits = RtLimits();
    const family = RT_FAMILIES.has(rule.trigger);
    const problem = RtRuleProblem(rule);
    const el = h('div', { class: 'rule' + (problem ? ' unfinished' : '') });

    const groups = [{ label: 'Many events', items: ROUTE_CATALOG.families.map(f => [f.id, f.label]) }];
    for (const platform of ['Twitch', 'YouTube', 'Kick', 'StreamElements', 'Streamlabs', 'Fourthwall']) {
        groups.push({ label: platform, items: ROUTE_CATALOG.triggers.filter(t => t.platform === platform).map(t => [t.id, `${t.platform}: ${t.label}`]) });
    }
    const known = RT_FAMILIES.has(rule.trigger) || RT_TRIGGERS.has(rule.trigger);
    if (rule.trigger === '') groups.unshift({ label: 'Not chosen yet', items: [['', 'Pick a trigger...']] });
    else if (!known) groups.push({ label: 'Not in the list', items: [[rule.trigger, rule.trigger]] });
    const trigger = RtFocus(RtSelect(groups, rule.trigger, { 'aria-label': 'Trigger' }), `t${ri}`);
    trigger.addEventListener('change', () => el.isConnected !== false && RtEdit(w => { const r = RtRuleAt(w, ri); if (r) RtChangeTrigger(r, trigger.value); }, true));
    const remove = RtFocus(h('button', { type: 'button', class: 'icon-small', 'aria-label': 'Remove this rule', title: 'Remove this rule' }, '\xD7'), `rx${ri}`);
    remove.addEventListener('click', () => {
        if (remove.isConnected) RtEdit(w => w.routing.rules.splice(ri, 1), true);
    });
    const handle = RtFocus(h('button', { type: 'button', class: 'rule-handle', 'aria-label': `Move rule ${ri + 1}`, title: 'Drag to move this rule, or press Up or Down' }, h('span'), h('span'), h('span')), `mv${ri}`);     // 3.2.0-beta.4
    RtHookMove(handle, el, ri);
    // 3.2.0-beta.5: the printer of the rule, in its head beside the number (the handle before it), and its trigger on the line below
    const toList = RtFocus(h('select', { class: 'rule-printer', 'aria-label': `Printer of rule ${ri + 1}` }), `to${ri}`);
    RtFillRulePrinter(toList, rule.to);
    toList.addEventListener('change', () => el.isConnected !== false && RtEdit(w => RtAssignPrinter(RtRuleAt(w, ri), Math.round(num(toList.value))), true));
    el.append(h('div', { class: 'rule-head' }, handle, h('span', { class: 'rule-number' }, `Rule ${ri + 1}`), toList, remove), h('div', { class: 'rule-trigger' }, trigger));

    for (let ci = 0; ci < rule.when.length; ci++) el.append(RtBuildCondition(ri, ci));

    if (!family && rule.trigger !== '' && rule.when.length < limits.conditions) {
        const add = RtFocus(h('button', { type: 'button', class: 'small-button' }, rule.when.length === 0 ? 'Only when a parameter matches...' : 'Add a condition'), `ca${ri}`);
        add.addEventListener('click', () => el.isConnected !== false && RtEdit(w => { const r = RtRuleAt(w, ri); if (r) r.when.push(RtNewCondition(r)); }, true));
        el.append(h('div', { class: 'rule-actions' }, add));
    }
    const printer = RtConfigOf(rule.to);                                   // 3.2.0-beta.3: a printer on the Windows printer driver or the preview: what the rule prints on
    if (printer && (printer.mode === 'windows' || printer.mode === 'png') && rule.trigger !== '') el.append(RtBuildRulePaper(ri, rule, printer));
    el.append(h('p', { class: 'rule-summary' + (problem ? ' warn' : ''), 'data-rule': String(ri) }, RtRuleLine(rule)));
    return el;
}

// 3.2.0-beta.5: fills the list of printers of a rule: Choose a printer... while it has none, then every printer as number and name. A printer that is not set up cannot be chosen,
// unless it is the rule's already. It is filled again only when its content changed.
// 3.2.0-beta.8 (the audit of 19 October): the printers of those lists are made once for a building of the rules (RtBuildRules), not once for every rule: with 100 printers and 300
// rules that were 30,000 names and their texts at every status and every key typed in the box of a condition. rtRulePrintersNow holds them while RtBuildRules runs.
let rtRulePrintersNow = null;
function RtRulePrinters() {
    const count = 1 + working.extras.length, items = [];
    for (let slot = 1; slot <= count; slot++) items.push([String(slot), RtPickLabel(slot), !RtSetUp(slot)]);
    return { count, items, sig: JSON.stringify(items) };
}
function RtFillRulePrinter(select, to) {
    const p = rtRulePrintersNow || RtRulePrinters();
    const has = to >= 1 && to <= p.count;
    const own = has && p.items[to - 1][2];                         // the rule's own printer can be chosen while it is not set up
    const value = has ? String(to) : '0';
    const sig = JSON.stringify([p.sig, value, own]);
    if (select._rtSig === sig) return;
    select._rtSig = sig;
    let items = p.items;
    if (own) { items = items.slice(); items[to - 1] = [items[to - 1][0], items[to - 1][1], false]; }
    if (!has) items = [['0', 'Choose a printer...']].concat(items);
    RtSetOptions(select, items, value);
}

// 3.2.0-beta.5: the rules section, every rule in the order of the list. A rule is built again only when what it is built from changed: itself and its place, and of its printer
// what its row Prints on shows (the output, the paper, the tray, the trays of its driver); its list of printers is filled in place. The rule for everything else is the last row
// of the section, after Add a rule, and is filled by RtBuildElse. The switch Do not stop at first match is on while every rule is read.
function RtRuleSig(ri, rule, limits) {
    const c = RtConfigOf(rule.to), info = RtPrinterInfo(rule.to);
    return JSON.stringify([ri, rule, c ? [c.mode, c.paperSize, c.paperWidthMm, c.paperTray] : 0, info && Array.isArray(info.trays) ? [info.trays, info.traysNote || ''] : 0,
                           RtTrayKnown(), limits.conditions, limits.valueChars]);
}

function RtRulesHeading() {
    if (rtRulesOpen === null) rtRulesOpen = store.get(RT_RULES_KEY) !== 'false';
    rt$('rules-title').setAttribute('aria-expanded', String(rtRulesOpen));
    const count = rt$('rules-count'), problem = rt$('rules-problem');
    count.hidden = rtRulesOpen;
    count.textContent = rtRulesOpen ? '' : '(' + working.routing.rules.length + ')';
    problem.hidden = rtRulesOpen || (!rt$('rule-list').querySelector('.unfinished') && rt$('route-else-warning').hidden);
    problem.textContent = problem.hidden ? '' : 'Needs attention';
}

function RtSetRulesOpen(open) {
    if (!working || !working.extras.length || rtRulesOpen === open) return;
    rtRulesOpen = open;
    store.set(RT_RULES_KEY, String(open));
    RtRulesHeading();
}

function RtBuildRules(limits) {
    const wanted = [];
    rtRulePrintersNow = RtRulePrinters();
    try {
        working.routing.rules.forEach((rule, ri) => {
            const sig = RtRuleSig(ri, rule, limits);
            let rec = rtRuleRecs.get(ri);
            if (!rec || rec.sig !== sig) { rec = { el: RtBuildRule(ri), sig }; rtRuleRecs.set(ri, rec); }
            else {
                const list = rec.el.querySelector('select.rule-printer');
                if (list) RtFillRulePrinter(list, rule.to);
            }
            wanted.push(rec.el);
        });
    } finally { rtRulePrintersNow = null; }
    for (const ri of Array.from(rtRuleRecs.keys())) if (ri >= working.routing.rules.length) rtRuleRecs.delete(ri);
    RtSyncChildren(rt$('rule-list'), wanted);
    const add = rt$('add-rule'), full = working.routing.rules.length >= limits.rules;
    add.disabled = full;
    if (full) add.title = `Printer Bot takes up to ${limits.rules} rules.`; else add.removeAttribute('title');
    const all = rt$('allMatches');
    if (all !== document.activeElement) all.checked = !working.routing.stopAtFirstMatch;
}

// Windows queue names cannot contain NUL. Keep the queue separate from the displayed choice.
const RT_WIFI = '\0wifi:', RT_ADD_WIFI = '\0add';
const RT_THERMAL = /receipt|thermal|rongta|epson.*tm|\btm-?[tu]?\d|\bstar\b|\btsp\d*|xprinter|\bxp-?\d|\btp-?\d{2,}|\bbtp|\bsrp|\bct-?s\d|\brp-?\d|bixolon|citizen|munbyn|zjiang|gprinter|hprt|sunmi|\bpos\b|\bpos-?\d|escpos|80\s?mm|58\s?mm/i;
const rtPicks = new Map();

// Read the mode before the change event, not the new value in the Output list.
function RtPickConfig(slot) {
    if (slot !== 1) return RtExtraAt(working, slot);
    return {
        printer: str(NewestSetting('printer'), 300), mode: str(NewestSetting('mode'), 40),
        vcConnection: NewestSetting('vcConnection') === 'usb' ? 'usb' : 'wifi',
        vcAddress: str(NewestSetting('vcAddress'), 253).trim(), paperSize: PaperSizeNow(),
    };
}

const RtPickWifi = c => c.vcConnection === 'wifi' && (c.mode === 'vc500w' || (c.mode === 'png' && !!c.vcAddress));
const RtPickValue = c => RtPickWifi(c) ? RT_WIFI + c.vcAddress : c.printer.includes('\0') ? '' : c.printer;
const RtPickIdentity = value => value.startsWith(RT_WIFI) ? 'w:' + value.slice(RT_WIFI.length) : 'q:' + value;
const RtPrinterIdentity = c => RtPickWifi(c) ? 'w:' + str(c.vcAddress, 253).trim() : 'q:' + str(c.printer, 300);
const RtPickKey = identity => identity.startsWith('q:') ? identity.toLowerCase() : identity;

function RtStartPick(slot) {
    if (slot === 1) return RtPickConfig(1);
    rtLateUsed = false;
    return RtFromNewest() ? RtPickConfig(slot) : null;
}

function RtRepaintFirst() {
    const c = RtPickConfig(1);
    for (const id of ['mode', 'vcConnection', 'vcAddress']) rt$(id).value = c[id];
    rt$('paperWidthMm').value = c.mode !== 'escpos' && ['letter', '4x6'].includes(c.paperSize) ? c.paperSize : RollWidthShown();
    ApplyModeVisibility(c.mode);
    PrintersUpdateMore();
}

// The editor, note and USB question are local to the card. The choices themselves always come from settings.
function RtPickState(slot, c) {
    const key = JSON.stringify([c.id, c.printer, c.mode, c.vcConnection, c.vcAddress, c.paperSize]);
    let state = rtPicks.get(slot);
    if (!state || state.key !== key) {
        state = { key, adding: false, note: '', askUsb: !c.vcAddress };
        rtPicks.set(slot, state);
    }
    return state;
}

const RtInstalledQueue = name => name && pbStatus.printer.installed.find(n => n.toLowerCase() === name.toLowerCase());
const RtSavedCard = slot => slot === 1 ? pbStatus.settings : pbStatus.settings.extraPrinters?.[slot - 2];

function RtQueueMode(name, forUsbQuestion = false) {
    const pc = pbStatus.printer;
    const installed = RtInstalledQueue(name);
    const driver = installed && pc.drivers && hasOwn(pc.drivers, installed) ? pc.drivers[installed] : '';
    if ([name, driver].some(s => /VC-500W/i.test(s))) return 'vc500w';
    const both = name + ' ' + driver;
    if (/epson/i.test(both) && !/\btm(?:\b|-?[a-z]?\d)|receipt|thermal|text only|esc\/?pos|\bpos(?:\b|-?\d)/i.test(both)) return 'windows';
    // These extra receipt hints change Output but must not suppress the USB question.
    return [name, driver].some(s =>
        RT_THERMAL.test(s) || (!forUsbQuestion && /text only|esc\/pos/i.test(s))) ? 'escpos' : 'windows';
}

// A queue can disappear while a pick waits for the save timer or a retry.
function RtCheckPendingUsb() {
    const patch = pendingSettings;
    if (patch.mode !== 'png' && patch.vcConnection === 'usb' && (printerPicks.has(patch) || patch.ifPrinter)) {
        const queue = patch.printer ?? patch.ifPrinter?.[0].slice(2);
        if (!RtInstalledQueue(queue)) patch.vcConnection = 'wifi';
    }
    // Extra cards travel together. Leave saved USB settings alone on the other cards.
    if (!patch.extraPrinters || patch.extraPrinters === restoreSent?.settings.extraPrinters) return;
    patch.extraPrinters.forEach((card, i) => {
        if (card.mode === 'png' || card.vcConnection !== 'usb' || !card.printer || RtInstalledQueue(card.printer)) return;
        if (pbStatus.settings.extraPrinters?.some(saved => saved?.printer === card.printer && saved.mode === card.mode && saved.vcConnection === 'usb')) return;
        card.vcConnection = 'wifi';
        const current = working?.extras[i];
        if (current?.printer === card.printer && current.mode === card.mode) current.vcConnection = 'wifi';
    });
}

function RtChoosePrinter(slot, value, typed = false) {
    const c = RtStartPick(slot);
    if (!c) return;
    let patch;
    if (value.startsWith(RT_WIFI)) {
        patch = { mode: 'vc500w', vcConnection: 'wifi', vcAddress: value.slice(RT_WIFI.length) };
    } else {
        patch = { printer: value, vcConnection: 'wifi' };
        if (value) patch.mode = RtQueueMode(value);
        else if (RtPickWifi({ ...c, ...patch })) Object.assign(patch, { mode: 'escpos', paperSize: 'roll' });
        if (patch.mode === 'vc500w' && RtInstalledQueue(value)) patch.vcConnection = 'usb';
    }
    RtSavePick(slot, c, patch, typed);
}

function RtOutputAllowed(c, mode, slot) {
    if (!RtPickWifi(c)) return RT_MODES.includes(mode);
    if (mode !== 'png') return mode === 'vc500w';
    if (c.vcAddress) return true;
    // Keep Preview available while a queue's sticker pick is still waiting to save.
    const saved = RtSavedCard(slot);
    return Protected(slot === 1 ? 'mode' : 'extraPrinters') && !!saved && !RtPickWifi(saved);
}

function RtChooseOutput(slot, mode, letter = false) {
    const select = slot === 1 ? rt$('printer') : document.querySelector('select[data-k="p' + slot + '"]');
    if (!select) return;
    const shown = RtPickIdentity(select.value);
    const late = rtLate;
    const c = RtStartPick(slot);
    if (!c) { rtLate = late; return; }
    const saved = slot > 1 && pbStatus.settings.extraPrinters?.[slot - 2];
    if (RtPickKey(shown) !== RtPickKey(RtPrinterIdentity(c)) &&
        (!saved || RtPickKey(shown) !== RtPickKey(RtPrinterIdentity(saved)))) {
        if (slot === 1) RtRepaintFirst();
        else {
            rtLate = late;
            const rec = rtRecs.get(slot);
            if (rec) rec.sig = null;
            RtBuild();
            RtRefreshWords();
        }
        SayChangedElsewhere();
        return;
    }
    const wifi = RtPickWifi(c);
    if (!RtOutputAllowed(c, mode, slot)) {
        if (slot > 1) rtLate = late;
        const list = slot === 1 ? rt$('mode') : document.querySelector('select[data-k="m' + slot + '"]');
        if (list) list.value = c.mode;
        return;
    }
    const patch = { mode };
    if (!wifi && c.printer) {
        const installed = RtInstalledQueue(c.printer);
        if (mode === 'vc500w') patch.vcConnection = installed && RtQueueMode(c.printer) === 'vc500w' ? 'usb' : 'wifi';
        // Preview uses this flag to remember the selected queue, even if Windows no longer lists it.
        else if (mode === 'png') patch.vcConnection = 'usb';
    }
    if (letter) patch.paperSize = 'letter';
    if (slot === 1) RtGuardOutput(shown, c, patch);
    RtSavePick(slot, c, patch);
}

// Printer, Output and the care buttons submit a single edit here.
function RtSavePick(slot, c, patch, typed) {
    if (patch.mode === 'escpos' && ['letter', '4x6'].includes(c.paperSize)) patch.paperSize = 'roll';
    const changes = [];
    if (patch.mode && patch.mode !== c.mode) changes.push('Output is now ' + RT_MODE_NAMES[patch.mode] + '.');
    if (patch.paperSize && patch.paperSize !== c.paperSize) changes.push(patch.paperSize === 'roll' ? 'Paper is now a roll.' : 'Paper is now Letter.');

    function apply(card) {
        Object.assign(card, patch);
        const state = RtPickState(slot, card);
        // A queue picked for stickers can still have an old Wi-Fi address.
        state.askUsb = patch.mode === 'vc500w' && patch.vcConnection === 'wifi' && !RtHasChoice(patch);
        state.usbBefore = state.askUsb ? pbStatus : null;
        state.adding = false;
        state.note = changes.join(' ');
        if (typed) VcResaved(slot);
    }
    if (slot > 1) {
        apply(c);
        RtFinishEdit(true);
        return;
    }
    if (RtHasChoice(patch)) {
        printerPicks.add(pendingSettings);
        delete pendingSettings.ifPrinter;
    }
    apply(c);
    if (pendingSettings.ifPrinter) outputKeys.set(pendingSettings, RtPickKey(RtPrinterIdentity(c)));
    Object.assign(pendingSettings, patch);
    for (const id of Object.keys(patch)) {
        if (id === 'paperSize') rt$('paperWidthMm').value = patch.paperSize === 'roll' ? RollWidthShown() : patch.paperSize;
        else if (id !== 'printer') rt$(id).value = patch[id];
    }
    ApplyModeVisibility(c.mode);
    PrintersUpdateMore();
    saveFailedNote = '';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(SaveSettings, 400);
}

function RtOutputDescription(mode, c, slot) {
    for (const option of mode.options) option.disabled = !RtOutputAllowed(c, option.value, slot);
    if (RtPickWifi(c)) return 'This printer only prints stickers. Choose another printer above to use the other outputs.';
    return modeText(c.mode);
}

function RtExtraOutput(slot, extra) {
    const mode = RtFocus(RtSelect(RT_MODES.map(m => [m, RT_MODE_NAMES[m]]), extra.mode, { 'aria-label': 'Output' }), 'm' + slot);
    mode.addEventListener('change', () => { if (mode.isConnected) RtChooseOutput(slot, mode.value); });
    return RtRow('Output', RtOutputDescription(mode, extra, slot), mode);
}

// Extra cards keep other cards' Windows queues disabled. A remembered queue on Wi-Fi is free.
function RtNamesInUse() {
    const used = new Set();
    const one = RtPickConfig(1);
    if (!RtPickWifi(one)) used.add((one.printer || RtPrinterName(1)).toLowerCase());
    for (const e of working.extras) if (!RtPickWifi(e) && e.printer) used.add(e.printer.toLowerCase());
    return used;
}

function RtBindPrinter(select, slot) {
    const box = RtFocus(h('input', { type: 'text', maxlength: '253', spellcheck: 'false', autocomplete: 'off', placeholder: '192.168.1.50 or printer.lan', 'aria-label': 'Wi-Fi printer address' }), 'va' + slot);
    const editor = RtRow('Wi-Fi printer address', RT_VC_ADDRESS_TEXT, box, 'printer-address');
    const note = h('p', { class: 'note printer-change vc-address-note', role: 'status' });
    if (slot === 1) note.id = 'vc-address-note';
    const usb = h('p', { class: 'note printer-usb' }, 'Over USB the printer cannot tell the dock when it is asleep, out of tape or blocked.');
    select.closest('.setting').after(note, usb, editor);
    select._pick = { slot, box, editor, note, usb };
    editor.hidden = note.hidden = usb.hidden = true;

    select.addEventListener('change', () => {
        if (!select.isConnected) return;
        const option = select.selectedOptions[0];
        const c = RtPickConfig(slot);
        if (!option || option.disabled) {
            select.value = RtPickValue(c);
            return;
        }
        if (option.value !== RT_ADD_WIFI) {
            RtChoosePrinter(slot, option.value);
            return;
        }
        select.value = RtPickValue(c);
        const state = RtPickState(slot, c);
        state.adding = true;
        state.note = '';
        box.value = '';
        RtShowAddressEditor(select, state);
        box.focus();
    });
    box.addEventListener('keydown', ev => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        const state = RtPickState(slot, RtPickConfig(slot));
        state.adding = false;
        state.note = '';
        RtShowAddressEditor(select, state);
        select.focus();
    });
    box.addEventListener('change', () => {
        if (editor.hidden || !box.isConnected) return;
        const address = RtVcAddressClean(box.value);
        if (address) {
            RtChoosePrinter(slot, RT_WIFI + address, true);
            return;
        }
        const state = RtPickState(slot, RtPickConfig(slot));
        state.note = RtVcAddressRefused(box.value, address);
        RtShowAddressEditor(select, state);
    });
}

function RtShowAddressEditor(select, state) {
    const { editor, box, note } = select._pick;
    editor.hidden = !state.adding;
    if (editor.hidden) box.value = '';
    if (note.textContent !== state.note) note.textContent = state.note;
    note.hidden = !state.note;
    RtShowUsbQuestion(select, select._pick.slot, state);
}

function RtCanAskUsb(slot, c, state) {
    if (!state.askUsb || !RtIsStickerWifi(c)) return false;
    const waiting = slot === 1 ? Protected('mode') || Protected('vcConnection') : Protected('extraPrinters');
    if (!waiting) state.usbBefore = null;
    if (state.adding || !RtInstalledQueue(c.printer) || RtQueueMode(c.printer, true) !== 'windows') return false;
    const saved = RtSavedCard(slot);
    const sameQueue = saved && str(saved.printer, 300).toLowerCase() === c.printer.toLowerCase();
    // Until this pick settles, status can still show the previous choice or Preview on this queue.
    if (state.usbBefore && (pbStatus === state.usbBefore || (sameQueue && !RtPickWifi(saved)))) return true;
    return sameQueue && RtIsStickerWifi(saved) && str(saved.vcAddress, 253).trim() === c.vcAddress;
}

function RtShowUsbQuestion(select, slot, state) {
    const c = RtPickConfig(slot);
    const pick = select._pick;
    if (!RtCanAskUsb(slot, c, state)) {
        pick.question?.remove();
        pick.question = null;
        return;
    }
    if (pick.question?.state === state) return;
    pick.question?.remove();
    const yes = h('button', { type: 'button', class: 'inline-button printer-usb-yes' }, 'Yes, print stickers there');
    const question = h('span', null, 'Is ' + c.printer + ' a VC-500W connected by USB?');
    pick.question = h('p', { class: 'note printer-change' }, question, ' ', yes);
    pick.question.state = state;
    pick.usb.after(pick.question);
    yes.addEventListener('click', () => {
        if (!yes.isConnected) return;
        const late = rtLate;
        const current = RtStartPick(slot);
        if (!current || RtPickState(slot, current) !== state || !RtCanAskUsb(slot, current, state)) {
            rtLate = late;
            RtSyncPrinterSelects();
            return;
        }
        RtSavePick(slot, current, { printer: current.printer, mode: 'vc500w', vcConnection: 'usb' });
    });
}

function RtPrinterAddresses() {
    const addresses = new Set();
    const add = value => { const address = RtVcAddressClean(value); if (address) addresses.add(address); };
    function extras(list) {
        if (Array.isArray(list)) for (const e of list) if (e) add(e.vcAddress);
    }
    add(pbStatus.settings.vcAddress);
    extras(pbStatus.settings.extraPrinters);
    add(inFlight.vcAddress?.value);
    extras(inFlight.extraPrinters?.value);
    add(pendingSettings.vcAddress);
    extras(pendingSettings.extraPrinters);
    extras(working.extras);
    return addresses;
}

function RtFillPrinterSelect(select, slot, used, addresses) {
    const c = RtPickConfig(slot);
    const pc = pbStatus.printer;
    const value = RtPickValue(c);
    const auto = pc.auto && pc.name ? 'Auto-detect (' + pc.name + ')' : 'Auto-detect';
    const items = [['', slot === 1 ? auto : 'Choose a printer...']];
    const stored = c.printer.toLowerCase();
    const seen = new Set();
    for (const name of pc.installed) {
        const key = name.toLowerCase();
        if (!name || name.includes('\0') || seen.has(key)) continue;
        seen.add(key);
        const queue = key === stored ? c.printer : name;
        const disabled = slot > 1 && key !== stored && used.has(key);
        items.push([queue, PrinterQueueLabel(name, pc), disabled]);
    }
    if (stored && !seen.has(stored) && !stored.includes('\0')) items.splice(1, 0, [c.printer, PrinterQueueLabel(c.printer, pc)]);
    for (const address of addresses) items.push([RT_WIFI + address, 'VC-500W on Wi-Fi (' + address + ')']);
    if (value === RT_WIFI) items.push([RT_WIFI, 'VC-500W on Wi-Fi (no address yet)']);
    items.push([RT_ADD_WIFI, 'Add a Wi-Fi sticker printer by address...']);
    const sig = JSON.stringify(items);
    if (select._rtSig !== sig) {
        RtSetOptions(select, items, value);
        select._rtSig = sig;
    } else if (select.value !== value) select.value = value;
    select._pick.usb.hidden = !(RtIsSticker(c) && c.vcConnection === 'usb' && (slot === 1 || !!value));
    RtShowAddressEditor(select, RtPickState(slot, c));
}

function RtExtraPrinterRow(slot) {
    const select = RtFocus(h('select', { 'aria-label': 'Printer ' + slot }), 'p' + slot);
    const info = RtPrinterInfo(slot);
    const frag = document.createDocumentFragment();
    frag.append(RtRow('Printer', info && info.note ? info.note : '', select, 'printer-row'));
    RtBindPrinter(select, slot);
    return frag;
}

// ---- Letter paper, the print profile and High Roller for each printer (3.0.0-beta.5) -------------------------------------------------------------
// Letter paper (8.5 x 11 in) is for the Windows printer driver and the preview: a thermal printer prints on its roll. Color is for the Windows printer driver alone. The action
// holds to the same two rules, so a file written by hand cannot get around them. The dock keeps them too: the Letter entry is off while the output is thermal, and choosing
// thermal takes a printer off Letter.

const RT_PAPER_TEXT = 'Letter paper (8.5 x 11 in) and the 4 x 6 in card (printed in landscape) work with the Windows printer driver and the preview. A thermal printer prints on its roll.';
const RT_PROFILE_TEXT = 'Color prints the receipt as it looks, with nothing shaded. Black and white shades pictures into dots.';
const RT_LAYOUT_TEXT = 'Scaled like 80 mm keeps the receipt as it is on a roll, blown up to the page: a big picture and a small box for the message. Large message puts a small picture, the amount, the name and the time at the top and the platform logo at the bottom, and gives all the space between to the message and its pictures. A list of gifted subs uses all that space too, so up to 100 names fit one page. Only High Roller cheers, High Roller Super Chats, gift subs and gifted memberships print this way; every other receipt on this printer prints Scaled like 80 mm.';
const RT_HIGH_ROLLER_TEXT = 'This printer prints High Roller cheers with their styled message and the pictures in it. Off prints them as ordinary cheers with plain text and no pictures.';

const RtIsLetter = (c) => c.paperSize === 'letter' && c.mode !== 'escpos' && c.mode !== 'vc500w';      // 3.2.0: a sticker printer prints on its tape, whatever paperSize says (the action holds to the same)
const RtIsSticker = (c) => !!c && c.mode === 'vc500w';
const RtIsStickerWifi = (c) => RtIsSticker(c) && c.vcConnection !== 'usb';
// The row Image fit shows where the large layout is on: Letter paper (RtIsLetter) and the Letter layout of that printer is Large message. The layout is the one that is shown now,
// also while its choice waits for its save (printer 1: the select, printers 2 and up: the working copy).
// 3.2.0-beta.2: a card of 4 x 6 in, printed in landscape: a page as Letter is (the Windows printer driver or the preview), with its own fixed layouts, the print profile and Image fit
const RtIsCard = (c) => c.paperSize === '4x6' && c.mode !== 'escpos' && c.mode !== 'vc500w';
const RtIsPage = (c) => RtIsLetter(c) || RtIsCard(c);
const RtIsColor = (c) => RtIsPage(c) && c.mode === 'windows' && c.printProfile === 'color';
function RtPaperText(c, slot) {
    if (RtIsSticker(c)) {
        if (c.vcTapeMm > 0) return `${c.vcTapeMm} mm tape`;
        if (c.vcConnection === 'usb') return '50 mm tape';
        const info = RtPrinterInfo(slot);
        const sticker = info && info.sticker;
        const address = (c.vcAddress || '').trim();
        if (!address || !sticker || sticker.connection === 'usb') return 'tape not read yet';
        // Wi-Fi reports the address as the printer name. Only fall back to settings from that same status.
        const saved = slot === 1 ? pbStatus.settings : pbStatus.settings?.extraPrinters?.[slot - 2];
        const reported = (info.name || '').trim() || str(saved?.vcAddress).trim();
        if (address.toLowerCase() !== reported.toLowerCase()) return 'tape not read yet';
        if (sticker.tapeSeen > 0) return `${sticker.tapeSeen} mm tape`;
        return sticker.tapeRead ? 'waiting for tape width' : 'tape not read yet';
    }
    return RtIsLetter(c) ? 'Letter' : RtIsCard(c) ? '4 x 6 in' : `${c.paperWidthMm >= 70 ? 80 : 58} mm`;
}

// The settings of printer 1 as its controls show them now. The paper select holds '80', '58' or 'letter'. With Letter chosen the width of the roll is the one the action keeps.
function Rt1Config() {
    const paper = rt$('paperWidthMm').value;
    const kept = pbStatus && isObj(pbStatus.settings) ? num(pbStatus.settings.paperWidthMm) : 80;
    return {
        paperSize: paper === 'letter' || paper === '4x6' ? paper : 'roll', paperWidthMm: paper === 'letter' || paper === '4x6' ? kept : num(paper), mode: rt$('mode').value,
        printProfile: rt$('printProfile').value, letterLayout: rt$('letterLayout').value, dither: rt$('dither').value, allowHighRoller: rt$('allowHighRoller').checked,
        vcConnection: rt$('vcConnection').value === 'usb' ? 'usb' : 'wifi', vcAddress: rt$('vcAddress').value.trim(), vcTapeMm: RtVcTapeOf(rt$('vcTapeMm').value), vcQuality: rt$('vcQuality').value, vcCut: rt$('vcCut').value,
        paperTray: RtTrayClean(rt$('paperTray').value),                                         // 3.2.0-beta.3
    };
}

// The footer logo belongs to a stable printer id. Pictures travel only on
// explicit logo requests, outside the settings file and its shared size limit.
const RT_LOGO_STATES = ['none', 'on', 'off', 'damaged', 'busy'];
const RT_LOGO_MAX_CHARS = 240000;
const RT_LOGO_PREFIX = 'data:image/png;base64,';
const RtLogoValidId = id => typeof id === 'string' && /^[a-z0-9]{1,16}$/.test(id) && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(id);

function RtLogoHeader(view) {
    // Bound the decoded size before giving a file to the browser. File names
    // and the MIME type supplied by an operating system can both be wrong.
    const n = view.byteLength;
    if (n >= 33 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
        view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) {
        for (let i = 33; i + 12 <= n; i += 12 + view.getUint32(i)) {
            const type = view.getUint32(i + 4);
            if (type === 0x6163544c) throw Error('Choose a still PNG or JPEG. Animated PNGs cannot be used.');
            if (type === 0x49444154) break;
        }
        return [view.getUint32(16), view.getUint32(20)];
    }
    if (n >= 4 && view.getUint16(0) === 0xffd8) {
        // JPEG size is in a start-of-frame marker after optional APP segments.
        let i = 2;
        while (i + 4 <= n && view.getUint8(i) === 0xff) {
            while (i < n && view.getUint8(i) === 0xff) i++;
            if (i + 3 > n) break;
            const marker = view.getUint8(i++), size = view.getUint16(i);
            if (size < 2 || i + size > n || marker === 0xda || marker === 0xd9) break;
            if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8)
                return [view.getUint16(i + 5), view.getUint16(i + 3)];
            i += size;
        }
    }
    throw Error('Choose a PNG or JPEG picture.');
}

// Preview only bounded PNG data. The core independently decodes and rebuilds
// every submitted PNG, including pictures from a backup.
function RtLogoPng(png, pairWidth = 0) {
    if (typeof png !== 'string' || png.length > (pairWidth ? 24000 : RT_LOGO_MAX_CHARS) || png.length % 4 ||
        !png.startsWith('iVBORw0KGgo') || !/^[A-Za-z0-9+/]+={0,2}$/.test(png)) return false;
    try {
        const image = new DataView(Uint8Array.from(atob(png), c => c.charCodeAt(0)).buffer);
        if (image.byteLength < 45 ||
            image.getUint8(28) !== 0 || image.getUint32(image.byteLength - 12) !== 0 ||
            image.getUint32(image.byteLength - 8) !== 0x49454e44) return false;
        const [w, h] = RtLogoHeader(image);
        if (pairWidth) return w === pairWidth && h === 104 && image.getUint8(24) === 1 && image.getUint8(25) === 0;
        return w > 0 && h > 0 && w <= 1200 && h <= 270 && image.getUint8(24) === 8 && [2, 6].includes(image.getUint8(25));
    } catch { return false; }
}

async function RtLogoPicture(file) {
    if (file.size > 20000000) throw Error('Choose a PNG or JPEG up to 20 MB.');
    const [w, h] = RtLogoHeader(new DataView(await file.arrayBuffer()));
    if (!w || !h || w > 12000 || h > 12000 || w * h > 16000000)
        throw Error('Choose a picture up to 16 megapixels and 12,000 pixels per side.');
    const bitmap = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let scale = Math.min(1, 1200 / bitmap.width, 270 / bitmap.height);
        for (;;) {
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const png = canvas.toDataURL('image/png').slice(RT_LOGO_PREFIX.length);
            if (png.length <= RT_LOGO_MAX_CHARS || scale < 0.001) {
                if (!RtLogoPng(png)) throw Error('The logo could not be prepared. Choose another picture.');
                return png;
            }
            scale *= 0.8;
        }
    } finally { bitmap.close(); }
}

// The core handles one logo request at a time. Serialize previews, edits
// and restores, and recheck the saved slot before each queued request.
const rtLogos = new Map();
const rtLogoRefresh = new Set();
// Only the identity of an interrupted Off change survives a disconnect.
// A matching printer can be checked again, never written again automatically.
const rtInterruptedOff = new Map();
let rtLogoBusyTimer = null;
let rtLogoRequest = null, rtLogoQueue = Promise.resolve(), rtLogoSession = 0;
const RtLogoBusy = () => Array.from(rtLogos.values()).some(x => x.writing || x.rp?.preparing);

function RtResetLogos() {
    rtLogoSession++;
    for (const [id, entry] of rtLogos) {
        if (entry.checkOff) rtInterruptedOff.set(id, { endpoint: statusEndpoint, target: entry.target });
        RtDropRongta(entry);
    }
    rtLogos.clear();
    rtLogoRefresh.clear();
    clearTimeout(rtLogoBusyTimer);
    rtLogoBusyTimer = null;
    rtLogoRequest?.finish({ ok: false, error: 'connection' });
    rtLogoQueue = Promise.resolve();
}

function RtLogoReply(data) {
    const req = rtLogoRequest;
    if (req && data.req === req.req) {
        if (data.id === req.id && typeof data.ok === 'boolean' &&
            (!data.ok || RT_LOGO_STATES.includes(data.state))) req.finish(data);
        return;
    }
    // Another dock changed a picture, possibly without changing its on/off
    // state. Use its write acknowledgement only to request a fresh preview.
    // Read replies never trigger reads, even when the printer has no logo.
    if (!statusSeen || !working || data.ok !== true || typeof data.req !== 'string' ||
        !/^write-[0-9a-f]{32}$/.test(data.req) || !RtLogoValidId(data.id) ||
        !['none', 'on', 'off'].includes(data.state) || hasOwn(data, 'png')) return;
    const slot = data.id === 'n1' ? 1 : working.extras.findIndex(p => p.id === data.id) + 2;
    if ((slot === 1 && data.id !== 'n1') || !RtLogoTarget(slot)) return;
    RtDropRongta(rtLogos.get(data.id));
    if (RtPrinterInfo(slot)?.rongta) RequestStatus();
    rtLogoRefresh.add(data.id);
    RtRenderLogos();
}

function RtLogoCommand(command, args, current = () => true) {
    const session = rtLogoSession;
    const { id, slot } = args;
    rtLogoQueue = rtLogoQueue.then(() => {
        if (session !== rtLogoSession || !sbConnected || !statusSeen || !sessionKey)
            return { ok: false, error: 'connection' };
        if (!current() || !RtLogoValidId(id) || id !== (slot === 1 ? 'n1' : RtSavedCard(slot)?.id))
            return { ok: false, error: 'changed' };
        return new Promise(resolve => {
            const req = (command === 'getLogo' || command === 'prepareRongta' ? '' : 'write-') + TkRandomId();
            const finish = data => {
                if (rtLogoRequest?.req !== req) return;
                clearTimeout(timer);
                rtLogoRequest = null;
                const info = RtPrinterInfo(slot);
                if (data.ok && !command.endsWith('Rongta') && info && (slot === 1 || RtSavedCard(slot)?.id === id)) {
                    info.logo = data.state;
                    const entry = rtLogos.get(id);
                    if (entry) {
                        entry.error = entry.checkOff && data.state === 'on'
                            ? 'The logo is still on. Switch it off again before printing.' : '';
                        entry.checkOff = false;
                        if (command === 'setLogo') entry.png = args.png;
                        if (command === 'getLogo') entry.png = RtLogoPng(data.png) ? data.png : '';
                        if (data.state === 'none') entry.png = '';
                    }
                }
                resolve(data);
            };
            const wait = command === 'uploadRongta' ? 110000 : command === 'prepareRongta' ? 60000 : 10000;
            const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), wait);
            rtLogoRequest = { req, id, finish };
            if (command === 'uploadRongta' || command === 'forgetRongta' || command === 'useRongta') rtLogos.get(id).rp.sent = true;
            Send(command, { ...args, req }).then(ok => { if (!ok) finish({ ok: false, error: 'connection' }); });
        });
    });
    return rtLogoQueue;
}

function RtLogoError(reason) {
    if (reason === 'busy') return 'Printer Bot is using a logo. Try again in a moment.';
    if (reason === 'changed') return 'The printer changed. Check the printer and try again.';
    if (reason === 'not-saved') return 'Printer Bot could not save the printer settings. Try saving again.';
    if (reason === 'connection' || reason === 'timeout') return 'Printer Bot did not confirm the logo. Check the connection and try again.';
    if (reason === 'damaged') return 'The logo is missing or damaged. Remove it and choose the picture again.';
    return str(reason, 200) || 'Printer Bot could not use this logo.';
}

function RtLogoTarget(slot) {
    const saved = RtSavedCard(slot), card = RtPickConfig(slot);
    const id = slot === 1 ? 'n1' : saved?.id;
    if (!saved || !card || !RtLogoValidId(id) || (slot > 1 && card.id !== id) ||
        RtPrinterIdentity(saved) !== RtPrinterIdentity(card) || saved.mode !== card.mode) return '';
    const c = RtConfigOf(slot);
    const cardOnly = RtIsCard(c) && !RtPapersOf(c, slot).has('letter');
    if (!RtPrinterInfo(slot)?.logo || RtIsSticker(c) || (cardOnly && RtRongtaMode(slot) !== 'uncertain')) return '';
    return JSON.stringify([id, slot, saved.mode, RtPrinterIdentity(saved), cardOnly]);
}

// Capture the target before opening the picker. Never send a late decode to a
// different printer, or let a reply from the previous connection repaint it.
async function RtChangeLogo(entry, state, file) {
    const { id, slot, target } = entry;
    const current = () => sbConnected && statusSeen && !restoreSent && !backupSaving &&
        rtLogos.get(id) === entry && target === RtLogoTarget(slot);
    const stale = () => {
        if (file) SayChangedElsewhere('The selected logo was not saved. Check the printer and choose the picture again.');
    };
    if (!current() || entry.writing || entry.loading) return stale();
    RtDropRongta(entry);
    if (entry.rp) entry.rp.notice = '';
    entry.writing = true;
    entry.checkOff = state === 'off';
    entry.error = '';
    UpdateBackupControls();
    RtRenderLogos();
    try {
        const png = file ? await RtLogoPicture(file) : '';
        if (!current()) return stale();
        const reply = await RtLogoCommand(file ? 'setLogo' : 'logoState',
            file ? { slot, id, png } : { slot, id, state }, current);
        if (reply.ok && (file || state === 'remove') && current() && RtPrinterInfo(slot)?.rongta) RequestStatus();
        if (!reply.ok) {
            entry.error = RtLogoError(reply.error);
            if (reply.error === 'changed' && !current()) stale();
            if (entry.checkOff && (reply.error === 'timeout' || reply.error === 'connection')) {
                if (current()) rtLogoRefresh.add(id);
            } else {
                entry.checkOff = false;
                if (reply.error === 'timeout' && current()) { entry.png = ''; RequestStatus(); }
            }
        }
    } catch (e) {
        entry.error = e instanceof Error ? e.message : 'The picture could not be read. Choose another PNG or JPEG.';
    } finally {
        entry.writing = false;
        UpdateBackupControls();
        RtRenderLogos();
    }
}

async function RtReadLogo(entry) {
    RtDropRongta(entry);
    const { id, slot, target } = entry;
    const current = () => !restoreSent && rtLogos.get(id) === entry && target === RtLogoTarget(slot);
    entry.loading = true;
    entry.error = '';
    entry.png = '';
    // A second dock can still be restoring the remaining printers. Give
    // refreshes more time than an initial preview without delaying writes.
    const waits = rtLogoRefresh.delete(id) ? [250, 600, 1200] : [250];
    let reply = await RtLogoCommand('getLogo', { slot, id }, current);
    for (const delay of waits) {
        if (reply.error !== 'busy' || !current()) break;
        await new Promise(resolve => setTimeout(resolve, delay * (1 + Math.random())));
        if (current()) reply = await RtLogoCommand('getLogo', { slot, id }, current);
    }
    entry.loading = false;
    if (rtLogos.get(id) !== entry) return;
    entry.readFailed = !reply.ok && !restoreSent;
    if (!reply.ok && !restoreSent) entry.error = RtLogoError(reply.error);
    else if (reply.ok && reply.state !== 'none' && !entry.png) entry.error = 'The preview could not be read. Try loading it again.';
    RtRenderLogos();
}

// A preparation never writes to the printer. A transfer needs a token
// from the exact preview still on screen, for a named thermal queue.
const RT_RONGTA_INTERRUPTED = 'The upload may have been interrupted. First remove any unfinished logo upload from Windows, then turn the RP332 off and back on. Confirm the power cycle in the printer settings.';
const RT_RONGTA_CHANGED = 'The printer or settings changed. Check the queue and choose Upload again.';

function RtRongtaMode(slot) {
    const c = RtSavedCard(slot), info = RtPrinterInfo(slot);
    if (!['escpos', 'windows'].includes(c?.mode) || typeof c.printer !== 'string') return '';
    // Auto-detect and the Windows driver can resolve a held queue. Expose recovery only.
    if (c.mode === 'windows' && info?.rongta !== 'uncertain') return '';
    if (!c.printer.trim()) return slot === 1 && info?.name && info.rongta === 'uncertain' ? 'uncertain' : '';
    return !info?.auto && ['available', 'stored', 'slots', 'paused', 'unavailable', 'uncertain'].includes(info?.rongta) ? info.rongta : '';
}

// Older uploads ('stored') still follow the local file switch. Checking
// the optional source on an available queue only arms the next switch edit.
function RtRongtaSwitch(rp) {
    return rp?.opted && ['available', 'slots', 'paused', 'unavailable'].includes(rp.mode);
}

function RtRongtaCanUpload(slot) {
    const c = RtSavedCard(slot);
    return c?.mode === 'escpos' && !!c.printer?.trim() && !c.printer.startsWith('\\\\') && !c.printer.includes('\0') &&
        [58, 80].includes(c.paperWidthMm) && !RtIsPage(RtConfigOf(slot));
}

function RtRongtaKey(entry, submitted = false) {
    const { slot, id } = entry;
    if (!working || !sessionKey || !statusSeen || rtLogos.get(id) !== entry || entry.target !== RtLogoTarget(slot)) return '';
    if (!submitted && (RtQueueChangesPending() || backupSaving || !RtRongtaMode(slot) || entry.checkOff ||
        (slot === 1 && ['paperWidthMm', 'paperSize', 'dither', 'cut', 'feedDots'].some(Protected)))) return '';
    const saved = RtSavedCard(slot), shown = RtConfigOf(slot), info = RtPrinterInfo(slot);
    return JSON.stringify([entry.target, statusEndpoint, info.name, submitted ? null : [info.logo, info.rongta, info.rongtaAttempt], saved.paperWidthMm,
        saved.dither, saved.cut, saved.feedDots, shown.paperWidthMm, shown.dither]);
}

function RtDropRongta(entry) {
    const rp = entry?.rp;
    if (!rp) return;
    clearTimeout(rp.timer);
    rp.draft = null;
    rp.review.replaceChildren();
    rp.review.hidden = true;
}

function RtRongtaUsb(reply) {
    if (reply.transport !== 'usb') return '';
    const port = typeof reply.port === 'string' ? str(reply.port, 40).trim() : '';
    return ' (direct USB' + (port ? ' on ' + port : '') + ')';
}

function RtRongtaReview(entry, draft, reply) {
    const rp = entry.rp, width = RtConfigOf(entry.slot).paperWidthMm >= 70 ? 576 : 384;
    if (reply.queue !== draft.queue || typeof reply.token !== 'string' || !/^[0-9a-f]{32}$/.test(reply.token) ||
        !Array.isArray(reply.pairs) || reply.pairs.length !== 3 || !reply.pairs.every(png => RtLogoPng(png, width)))
        throw Error('The queue or logo previews could not be verified. Choose Upload again.');
    const cancel = h('button', { type: 'button', class: 'small-button', 'data-rongta': 'cancel' }, 'Cancel');
    const confirm = h('button', { type: 'button', class: 'small-button confirming', 'data-rongta': 'confirm' }, 'Replace all stored logos');
    confirm.disabled = true;
    const stop = message => {
        if (rp.draft !== draft || rp.sent) return;
        RtDropRongta(entry);
        rp.notice = message;
        rp.error = !!message;
        RtRenderLogos();
    };
    draft.loaded = new Set();
    const figures = ['Twitch', 'YouTube', 'Kick'].map((name, i) => {
        const img = h('img', { alt: name + ' with your receipt logo' });
        img.addEventListener('error', () => stop('A preview could not be displayed. Choose Upload again.'));
        img.addEventListener('load', () => {
            if (rp.draft !== draft) return;
            if (img.naturalWidth !== width || img.naturalHeight !== 104) return stop('A preview has the wrong size.');
            draft.loaded.add(i);
            if (draft.loaded.size === 3 && !entry.writing) confirm.disabled = false;
        });
        img.src = RT_LOGO_PREFIX + reply.pairs[i];
        return h('figure', null, h('figcaption', null, name), img);
    });
    draft.token = reply.token;
    draft.expires = Date.now() + 120000;
    rp.timer = setTimeout(() => stop('This preview expired. Choose Upload again.'), 120000);
    cancel.addEventListener('click', () => stop(''));
    confirm.addEventListener('click', () => {
        if (!confirm.disabled && rp.draft === draft && draft.loaded.size === 3)
            RtRongtaRun(entry, draft, 'uploadRongta');
    });
    rp.review.replaceChildren(
        h('div', null, 'Windows queue ', h('strong', null, draft.queue), RtRongtaUsb(reply)),
        ...figures,
        h('div', { class: 'logo-note warn' }, 'Make sure this queue goes to your Rongta RP332. This irreversible upload replaces EVERY logo slot, including logos saved by other programs. The old logos cannot be read back. Keep the printer powered on during the upload. Receipt logo will turn on.'),
        h('div', { class: 'logo-buttons' }, cancel, confirm));
    rp.review.hidden = false;
}

async function RtRongtaRun(entry, draft, command, file) {
    const { id, slot, rp } = entry;
    const session = rtLogoSession;
    const prepare = command === 'prepareRongta', upload = command === 'uploadRongta';
    const use = command === 'useRongta', desired = draft.state === 'on' ? 'slots' : 'paused';
    const current = () => entry.rp === rp && rp.draft === draft && draft.key && draft.key === RtRongtaKey(entry) &&
        (!upload || Date.now() < draft.expires) && (!draft.recovering || (rp.restarted.checked && rp.restartKey === draft.key));
    // Once submitted, a matching reply determines the outcome. Only repaint a
    // matching destination. Windows can report intermediate logo states.
    const sameTarget = () => entry.rp === rp && rp.draft === draft && draft.destination === RtRongtaKey(entry, true);
    if (entry.writing || entry.loading || rp.preparing || rp.draft !== draft) return;
    rp.preparing = prepare;
    entry.writing = !prepare;
    rp.sent = rp.error = false;
    rp.notice = prepare ? 'Preparing three previews\u2026' : upload ? 'Sending logos. Keep the printer powered on.'
        : use ? 'Saving the stored logo setting\u2026' : 'Switching to the local setting\u2026';
    rp.review.hidden = true;
    UpdateBackupControls();
    RtRenderLogos();
    try {
        if (!current()) throw Error(RT_RONGTA_CHANGED);
        if (prepare) draft.png = await RtLogoPicture(file);
        if (!current()) throw Error(RT_RONGTA_CHANGED);
        const extra = prepare ? { png: draft.png } : upload ? { token: draft.token } : { queue: draft.queue };
        if (use) extra.state = draft.state;
        if (draft.recovering) {
            extra.queue = draft.queue;
            extra.recovered = 'yes';
            if (draft.attempt) extra.attempt = draft.attempt;
        }
        const reply = await RtLogoCommand(command, { id, slot, ...extra }, current);
        if (prepare && !current()) throw Error(RT_RONGTA_CHANGED);
        if (use && ((reply.ok && (reply.queue !== draft.queue || reply.rongta !== desired)) ||
            (!reply.ok && ['timeout', 'connection'].includes(reply.error)))) {
            // Only fresh status can settle a lost preference change. A getLogo
            // reply describes the other source, and repeating the write is unsafe.
            rp.unconfirmed = { info: RtPrinterInfo(slot), desired };
            throw Error((desired === 'slots' ? 'On' : 'Off') + ' was not confirmed. Check the stored logo setting before printing.');
        }
        // The irreversible write may have finished even if the local
        // picture could not be saved. Refresh by ID without resending the job.
        const localFailure = upload && rp.sent && !reply.ok && typeof reply.error === 'string' &&
            (reply.error.startsWith('Windows completed the upload.') || reply.error.startsWith('The printer answered after upload.'));
        if (upload && (localFailure || (reply.ok && !sameTarget())) && session === rtLogoSession && sbConnected && statusSeen) {
            rtLogoRefresh.add(id);
            const info = RtPrinterInfo(slot);
            if (rtLogos.get(id) === entry && RtSavedCard(slot)?.printer === draft.queue && info?.rongta === 'uncertain')
                info.rongta = 'available'; // Intermediate progress before the upload completed.
        }
        if (localFailure) throw Error(str(reply.error, 400) + ' Do not repeat the upload.');
        if (!reply.ok) {
            if (reply.rongta === 'uncertain' && typeof reply.detail === 'string') {
                const detail = str(reply.detail, 240).replace(/\s+/g, ' ').trim();
                if (detail) throw Error(detail);
            }
            if (upload && rp.sent && (reply.rongta === 'uncertain' || ['connection', 'timeout'].includes(reply.error) ||
                /interrupted/i.test(str(reply.error, 400))))
                throw Error(RT_RONGTA_INTERRUPTED);
            if (upload && rp.sent && ['changed', 'failed', 'busy', 'not-saved'].includes(reply.error))
                throw Error('The upload was not confirmed. Check the Windows queue and printer settings before continuing.');
            throw Error(RtLogoError(reply.error));
        }
        if (prepare) {
            rp.notice = '';
            RtRongtaReview(entry, draft, reply);
            return;
        }
        const legacy = upload && reply.rongta === 'stored' && reply.state === 'on';
        if (upload && ((!legacy && reply.rongta !== 'slots') || reply.queue !== draft.queue))
            throw Error(RT_RONGTA_INTERRUPTED);
        const completed = upload
            ? (reply.transport === 'usb' ? 'The printer answered after upload. Queue ' + draft.queue + RtRongtaUsb(reply)
                : 'Windows reported completion for ' + draft.queue) + '. The logos stored in the printer cannot be read back.'
            : use ? 'Stored logos for ' + draft.queue + ' are ' + draft.state + '.'
            : 'Using the local logo setting for ' + draft.queue + '. The printer\u2019s stored logos were not erased.';
        if (!sameTarget()) {
            rp.notice = '';
            AddPageNotice(completed);
            return;
        }
        const info = RtPrinterInfo(slot);
        info.logo = reply.state;
        info.rongta = rp.mode = upload || use ? reply.rongta : 'available';
        rp.opted = upload || use;
        if (legacy) { entry.png = draft.png; entry.error = ''; }
        rp.notice = completed;
        if (!RtSavedCard(slot).printer.trim() || RtSavedCard(slot).mode === 'windows') AddPageNotice(completed);
    } catch (error) {
        rp.error = true;
        rp.notice = error instanceof Error ? error.message : 'Could not prepare this picture. Choose a PNG or JPEG.';
        if (rp.sent && !sameTarget()) AddPageNotice(draft.queue + ' \u2014 ' + rp.notice, 'error');
    } finally {
        if (entry.rp === rp && (!prepare || rp.error)) RtDropRongta(entry);
        rp.preparing = entry.writing = false;
        // A submitted transfer can itself be interrupted. Never carry the old
        // power-cycle confirmation over to another transfer.
        if (upload && rp.sent) rp.restartKey = '';
        if (upload && rp.sent && rp.mode === 'available') rp.opted = false;
        if (rp.sent && session === rtLogoSession && sbConnected && statusSeen) RequestStatus();
        rp.sent = false;
        UpdateBackupControls();
        RtRenderLogos();
    }
}

function RtRongtaSetup(entry, group, mode) {
    const { slot } = entry;
    const box = RtFocus(h('input', { type: 'checkbox', id: 'rongta-on-' + slot }), 'rongta-' + slot);
    const upload = RtFocus(h('button', { type: 'button', class: 'small-button', 'data-rongta': 'upload' }, 'Upload'), 'rongta-upload-' + slot);
    const picker = h('input', { type: 'file', id: 'rongta-file-' + slot, accept: 'image/png,image/jpeg,.png,.jpg,.jpeg', hidden: '' });
    const heading = h('h3', { class: 'advanced-group-title', id: 'rongta-title-' + slot }, 'Rongta RP332 stored logos');
    const intro = h('div', { class: 'setting-description' },
        'Optional. Use existing printer slots (1 Twitch, 2 YouTube, 3 Kick) without a picture on this PC.');
    const hint = h('div', { class: 'setting-description' });
    const restarted = h('input', { type: 'checkbox', id: 'rongta-restarted-' + slot });
    const recovery = h('label', { class: 'check' }, restarted, 'I removed any unfinished logo upload from Windows and turned the RP332 off and back on.');
    const review = h('div', { class: 'rongta-review', hidden: '' });
    const note = h('div', { class: 'setting-description rongta-note', role: 'status' });
    const root = h('section', { class: 'rongta-setup', 'aria-labelledby': heading.id }, heading, intro,
        h('label', { class: 'check' }, box, 'Use Rongta stored logos'), hint, recovery, upload, picker, review, note);
    group.append(root);
    const rp = { group, root, box, intro, hint, recovery, restarted, upload, picker, review, note, mode, opted: mode !== 'available', notice: '' };
    const fresh = () => {
        RtDropRongta(entry);
        rp.notice = '';
        rp.unconfirmed = null;
        const printer = RtSavedCard(slot).printer;
        return rp.draft = { key: RtRongtaKey(entry), destination: RtRongtaKey(entry, true), recovering: rp.mode === 'uncertain',
            queue: printer.trim() ? printer : RtPrinterInfo(slot).name, attempt: RtPrinterInfo(slot).rongtaAttempt };
    };
    rp.setPrinting = state => {
        if (rp.box.disabled || entry.rp !== rp || rp.mode !== RtRongtaMode(slot) ||
            (rp.mode === 'unavailable' && state !== 'off') || !RtRongtaKey(entry)) return RtRenderLogos();
        const draft = fresh();
        draft.state = state;
        RtRongtaRun(entry, draft, 'useRongta');
    };
    restarted.addEventListener('change', () => {
        if (!restarted.checked && !rp.sent) RtDropRongta(entry);
        rp.restartKey = restarted.checked ? RtRongtaKey(entry) : '';
        RtRenderLogos();
    });
    box.addEventListener('change', () => {
        if (box.disabled || entry.rp !== rp || rp.mode !== RtRongtaMode(slot)) return RtRenderLogos();
        if (!box.checked && rp.mode !== 'available') return RtRongtaRun(entry, fresh(), 'forgetRongta');
        RtDropRongta(entry);
        rp.opted = box.checked;
        rp.notice = '';
        RtRenderLogos();
    });
    upload.addEventListener('click', () => {
        const key = RtRongtaKey(entry);
        if (upload.disabled || entry.rp !== rp || !rp.opted || !key || !RtRongtaCanUpload(slot) ||
            rp.mode !== RtRongtaMode(slot) || (rp.mode === 'uncertain' && (!restarted.checked || rp.restartKey !== key))) return;
        fresh();
        picker.value = '';
        picker.click();
    });
    picker.addEventListener('change', () => {
        if (!picker.files[0]) return;
        if (entry.rp !== rp || !rp.draft) return SayChangedElsewhere(RT_RONGTA_CHANGED);
        RtRongtaRun(entry, rp.draft, 'prepareRongta', picker.files[0]);
    });
    return rp;
}

function RtRenderRongta(entry, group, waiting) {
    let rp = entry.rp;
    const mode = rp?.sent ? rp.mode : RtRongtaMode(entry.slot);
    if (rp && (!mode || rp.group !== group)) {
        RtDropRongta(entry);
        rp.root.remove();
        entry.rp = rp = null;
    }
    if (!mode) return;
    if (!rp) entry.rp = rp = RtRongtaSetup(entry, group, mode);
    const key = RtRongtaKey(entry);
    if (rp.draft && rp.draft.key !== key && !rp.sent) {
        rp.notice = rp.draft.recovering ? 'The recovery details changed. Check the queue and confirm the power cycle again.' : RT_RONGTA_CHANGED;
        RtDropRongta(entry);
        rp.error = true;
    }
    if (rp.mode !== mode) {
        rp.mode = mode;
        rp.opted = mode !== 'available';
        if (!rp.error) rp.notice = '';
    }
    if (rp.unconfirmed && rp.unconfirmed.info !== RtPrinterInfo(entry.slot)) {
        rp.error = rp.unconfirmed.desired !== mode;
        rp.notice = !rp.error ? '' : mode === 'slots' ? 'Stored logos are still on. Switch Receipt logo off before printing.'
            : 'The requested setting was not confirmed. Check the printer and its stored logos.';
        rp.unconfirmed = null;
    }
    const printer = RtSavedCard(entry.slot).printer, auto = !printer.trim();
    const recovering = mode === 'uncertain';
    rp.recovery.hidden = !recovering;
    if (!recovering || !key || rp.restartKey !== key) { rp.restartKey = ''; rp.restarted.checked = false; }
    rp.restarted.disabled = waiting || !key;
    rp.box.checked = rp.opted;
    rp.box.disabled = waiting || !!rp.preparing || !key || (recovering && !rp.restarted.checked);
    const recoveryOnly = !RtRongtaCanUpload(entry.slot);
    rp.intro.hidden = recoveryOnly || recovering;
    rp.upload.disabled = rp.box.disabled || recoveryOnly;
    rp.upload.hidden = !rp.opted || recoveryOnly;
    rp.hint.textContent = recovering ? 'Receipts for ' + (auto ? RtPrinterInfo(entry.slot).name : printer) + ' are held. ' + RT_RONGTA_INTERRUPTED +
        (recoveryOnly ? ' Then uncheck Use Rongta stored logos to use the local picture.'
            : ' Choose Upload to preview a replacement, or uncheck Use Rongta stored logos to use the local picture.')
        : mode === 'unavailable' ? 'Stored logos unavailable. Reconnect the original printer, or uncheck Use Rongta stored logos to return to this PC.'
        : mode === 'available' ? (rp.opted ? 'Turn on Receipt logo to use those slots without uploading.'
            : 'Check this box to use existing slots or upload new logos.')
        : mode === 'stored' ? 'Receipt logo is linked to the local picture. Uncheck to use that picture without erasing printer memory.'
        : 'Uncheck to return to the local setting without erasing printer memory.';
    if (rp.opted && !recovering && !recoveryOnly)
        rp.hint.textContent += ' Upload previews a separate image and replaces all slots after confirmation. It leaves the local picture unchanged.';
    rp.hint.classList.toggle('logo-error', recovering || mode === 'unavailable');
    rp.note.textContent = recovering && rp.notice === RT_RONGTA_INTERRUPTED ? '' : rp.notice;
    rp.note.hidden = !rp.note.textContent;
    rp.note.classList.toggle('logo-error', !!rp.error);
}

function RtLogoControls(group, entry) {
    const { slot } = entry;
    const box = RtFocus(h('input', { type: 'checkbox', id: 'logo-on-' + slot, 'aria-label': 'Receipt logo on printer ' + slot }), 'logo-on-' + slot);
    box.addEventListener('change', () => {
        if (box.disabled || (entry.rp?.mode || '') !== RtRongtaMode(slot)) return RtRenderLogos();
        const state = box.checked ? 'on' : 'off';
        if (RtRongtaSwitch(entry.rp)) entry.rp.setPrinting(state);
        else RtChangeLogo(entry, state);
    });
    const button = (key, text) => RtFocus(h('button', { type: 'button', class: 'small-button', 'data-logo-button': key }, text), 'logo-' + key + '-' + slot);
    const choose = button('choose', 'Choose logo'), remove = button('remove', 'Remove logo'), reload = button('reload', 'Reload preview');
    const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,.png,.jpg,.jpeg', hidden: '' });
    choose.addEventListener('click', () => { RtDropRongta(entry); picker.value = ''; picker.click(); });
    picker.addEventListener('change', () => { if (picker.files[0]) RtChangeLogo(entry, 'on', picker.files[0]); });
    remove.addEventListener('click', () => RtChangeLogo(entry, 'remove'));
    reload.addEventListener('click', () => {
        if (RtPrinterInfo(slot)?.logo === 'busy') { RequestStatus(); return; }
        rtLogoRefresh.add(entry.id);
        RtRenderLogos();
    });
    const preview = h('img', { class: 'logo-preview', alt: 'Receipt logo preview for printer ' + slot });
    const note = h('div', { class: 'setting-description logo-note', role: 'status' });
    const warning = h('div', { class: 'setting-description logo-note warn' }, 'This wide logo may print small beside the platform icon. A narrower picture will print larger.');
    const current = () => group._logo?.entry === entry && rtLogos.get(entry.id) === entry && statusSeen;
    preview.addEventListener('load', () => { if (current()) RtShowLogo(group); });
    preview.addEventListener('error', () => {
        if (current() && entry.png) { entry.error = 'The logo preview could not be read.'; entry.png = ''; RtShowLogo(group); }
    });
    const description = h('div', { class: 'setting-description' });
    group.replaceChildren(
        h('div', { class: 'logo-title' }, h('label', { class: 'setting-label', for: box.id }, 'Receipt logo'),
            h('label', { class: 'switch' }, box, h('span', { class: 'slider' }))),
        description,
        h('div', { class: 'logo-buttons' }, choose, remove, reload, picker), preview, warning, note);
    return { entry, box, choose, remove, reload, preview, warning, note, description };
}

function RtRenderLogos() {
    if (!statusSeen || !working || !sbConnected) return;
    for (const [id, entry] of rtLogos) {
        if (!entry.writing && entry.target !== RtLogoTarget(entry.slot)) {
            RtDropRongta(entry);
            rtLogos.delete(id);
        }
    }
    document.querySelectorAll('.receipt-logo[data-logo-slot]').forEach(RtShowLogo);
    // One automatic status request for a busy episode across all printers.
    // Keep the timer mark until the lock clears, with a manual retry if needed.
    const busy = Array.from(rtLogos.values()).some(entry => RtPrinterInfo(entry.slot)?.logo === 'busy');
    if (busy && rtLogoBusyTimer === null) {
        rtLogoBusyTimer = setTimeout(() => { if (sbConnected && statusSeen) RequestStatus(); }, 1500);
    } else if (!busy && rtLogoBusyTimer !== null) {
        clearTimeout(rtLogoBusyTimer);
        rtLogoBusyTimer = null;
    }
}

function RtShowLogo(group) {
    const slot = Number(group.getAttribute('data-logo-slot'));
    const state = RtPrinterInfo(slot)?.logo;
    const target = state && RtLogoTarget(slot);
    group.hidden = !target;
    if (!target) {
        if (group._logo) {
            const old = group._logo.entry;
            if (old.rp?.group === group) { RtDropRongta(old); old.rp = null; }
            group.replaceChildren();
            group._logo = null;
        }
        return;
    }
    const c = RtConfigOf(slot);
    const id = slot === 1 ? 'n1' : c.id;
    if (!rtLogos.has(id)) {
        const interrupted = rtInterruptedOff.get(id);
        rtInterruptedOff.delete(id);
        const checkOff = interrupted?.target === target && interrupted.endpoint === statusEndpoint;
        if (checkOff) rtLogoRefresh.add(id);
        rtLogos.set(id, { id, slot, target, checkOff, error: '', png: '' });
    }
    const entry = rtLogos.get(id);
    if (entry.target !== target) { group.hidden = true; return; }
    // A card has no footer. Only the queue recovery controls belong here.
    if (RtIsCard(c) && !RtPapersOf(c, slot).has('letter')) {
        if (group._logo?.entry !== entry) { group.replaceChildren(); group._logo = { entry }; }
        RtRenderRongta(entry, group, entry.writing || restoreSent || backupSaving || !sessionKey || state === 'busy');
        return;
    }
    if (group._logo?.entry !== entry) group._logo = RtLogoControls(group, entry);
    const { box, choose, remove, reload, preview, warning, note, description } = group._logo;
    const saved = state === 'on' || state === 'off';
    if (!saved && state !== 'busy') entry.png = '';
    if ((rtLogoRefresh.has(id) || (saved && !entry.png && !entry.error)) && state !== 'busy' &&
        !entry.loading && !entry.writing && !restoreSent && sessionKey &&
        group.closest('.printer-more')?.open !== false)
        RtReadLogo(entry);
    const paused = !!(entry.writing || entry.loading || restoreSent || backupSaving || !sessionKey);
    const waiting = paused || state === 'busy';
    RtRenderRongta(entry, group, waiting || entry.checkOff);
    const rp = entry.rp, slots = RtRongtaSwitch(rp);
    const help = slots ? 'Receipt logo controls the RP332 slots. Choosing or removing a picture on this PC does not change the printer.' +
        (rp.mode === 'available' && state === 'on' ? ' The local picture still prints until you turn on the slots.' : '')
        : rp ? 'Choose or remove a picture on this PC. The switch controls logo printing from either source.'
        : 'Choose a PNG or JPEG to save on this PC and print beside the platform icon. Turn the switch off to keep the picture for later.';
    if (description.textContent !== help) description.textContent = help;
    const active = document.activeElement;
    if ((entry.writing || entry.loading) && [box, choose, remove, reload].includes(active) && active.matches(':focus-visible'))
        group._logo.focus = active;
    box.checked = slots ? rp.mode === 'slots' || rp.mode === 'unavailable' : state === 'on';
    box.disabled = slots ? rp.box.disabled : !saved || waiting || entry.checkOff || rp?.mode === 'uncertain';
    choose.disabled = waiting || state === 'damaged';
    remove.hidden = !saved && state !== 'damaged';
    remove.disabled = waiting;
    reload.disabled = paused;
    reload.textContent = state === 'busy' ? 'Retry logo' : entry.checkOff ? 'Check logo' : 'Reload preview';
    reload.hidden = state !== 'busy' && !(entry.checkOff && !paused) && !((saved || entry.readFailed) && entry.error && !entry.png);
    // Disabling a focused control sends keyboard focus to the body. Leave
    // any other focus alone, including a move to another printer.
    if (!paused && group._logo.focus) {
        const previous = group._logo.focus;
        group._logo.focus = null;
        const next = previous.hidden || previous.disabled ? choose : previous;
        const lost = document.activeElement === document.body || (previous.hidden && document.activeElement === previous);
        if (group.isConnected && !next.disabled && lost && document.hasFocus())
            next.focus({ preventScroll: true });
    }
    const src = saved && entry.png ? RT_LOGO_PREFIX + entry.png : '';
    if (src !== (preview.getAttribute('src') || '')) {
        if (src) preview.src = src; else preview.removeAttribute('src');
    }
    preview.hidden = !src;
    // The widest platform mark (Kick) and the half-em gap leave the least
    // room. A rule can also print a Letter footer on a card printer.
    const inner = (RtIsLetter(c) || RtIsCard(c) ? 400 : c.paperWidthMm >= 70 ? 272 : 181) - 28;
    const room = inner - Math.min(0.7 * inner, 48 * 348 / 112) - 8;
    warning.hidden = slots || !src || !(preview.naturalWidth * 48 > preview.naturalHeight * room);
    const unconfirmed = entry.checkOff && !entry.writing;
    const error = unconfirmed ? 'Off was not confirmed. ' + (entry.loading ? 'Checking the saved logo\u2026'
        : state === 'busy' ? 'Use Retry logo before printing.' : 'Use Check logo before printing.')
        : entry.error || (state === 'damaged' || state === 'busy' ? RtLogoError(state) : '');
    const message = entry.writing ? (rp?.draft ? '' : 'Saving logo\u2026') : entry.loading && !unconfirmed ? 'Loading preview\u2026' : error ||
        (slots ? (src ? 'Local picture on this PC. ' : '') + (rp.mode === 'paused' ? 'Stored logos are off. Jobs already sent may still print with the logo.' : '')
            : state === 'off' ? 'Logo off. The picture is saved. Jobs already sent may still print with the logo.' : '');
    if (note.textContent !== message) note.textContent = message;
    note.hidden = !message;
    note.classList.toggle('logo-error', !!error);
}

// The rows of printer 1 that follow its paper and output: the Letter entry (not for thermal output, and not for an action that does not know it), the print profile (Letter on
// the Windows printer driver), the Letter layout (Letter on the Windows printer driver or the preview, 3.0.0-beta.10), the Image fit (the same, and the layout is Large message, 3.0.0)
// and the picture style (not for a color print, which has no shading).
// A row that is hidden keeps its value: the select is still there with what the action reported, and the printers 2 and up keep the value in their entry.
function RtRenderPaper1() {
    const c = Rt1Config();
    for (const o of Array.from(rt$('paperWidthMm').options)) if (o.value === 'letter' || o.value === '4x6') o.disabled = c.mode === 'escpos' || !(pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'paperSize'));
    const pages = RtPapersOf(c, 1);                                                          // 3.2.0-beta.3: the pages it prints, its own and its rules'
    rt$('print-profile-row').hidden = !(pages.size > 0 && c.mode === 'windows');
    rt$('paper-tray-row').hidden = !(pages.size > 0 && c.mode === 'windows' && RtTrayKnown());   // 3.2.0-beta.3: the tray, for a page on the Windows printer driver
    if (RtTrayKnown()) RtFillTraySelect(rt$('paperTray'), 1, RtTrayClean(rt$('paperTray').value), RT_TRAY_DEFAULT);
    rt$('letter-layout-row').hidden = !pages.has('letter');
    rt$('image-fit-row').hidden = !((pages.has('letter') && RtLayoutOf(c.letterLayout) === 'message') || pages.has('4x6'));     // 3.2.0-beta.2: the card sets its pictures with Image fit too
    rt$('picture-style-row').hidden = RtIsColor(c) || RtIsSticker(c);                        // 3.2.0: a sticker prints in colour, with nothing shaded
    rt$('paperWidthMm').closest('.setting').hidden = RtIsSticker(c);                         // ... on its tape (the Tape row), not on a roll
    rt$('mode-description').textContent = RtOutputDescription(rt$('mode'), c, 1);
    RtRenderLogos();
}

// The printers that were built in this page return the rows of printer 1 to the place they have with one printer
function RtReturnPrinterOne() {
    const single = rt$('printers-single');
    single.prepend(rt$('printer-one-more'));
    single.prepend(rt$('printer-one-main'));
    single.insertBefore(rt$('printer-one-hr'), rt$('add-printer-row'));
}

// "Allow Twitch High Roller prints" shows under every printer while High Roller is on (the box Twitch High Roller threshold (bits) holds a number above 0). When every printer has it off,
// High Roller prints nowhere, and the page says so under the box. (Its key is allowHighRoller, as before 3.0.2: only the words gained "Twitch", next to the switch for YouTube.)
// From 3.0.3 the box and that warning sit in the Twitch group of Advanced, and the summary line of a closed Advanced names the warning too (RenderAdvancedHint in app.js reads it after
// every status, through RenderOutdated, and as the box is typed in, through RenderBitsPerInchExample).
function RtHighRollerBits() {
    const n = parseInt(rt$('highRollerBits').value, 10);
    return n > 0 ? n : 0;
}

function RtRenderHighRoller() {
    const bits = RtHighRollerBits();
    document.querySelectorAll('.hr-row').forEach(el => { el.hidden = bits === 0; });
    const known = !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'allowHighRoller');
    const none = known && bits > 0 && !rt$('allowHighRoller').checked && (!working || working.extras.every(e => !e.allowHighRoller));
    const warning = rt$('high-roller-warning');
    warning.hidden = !none;
    warning.textContent = none ? `Twitch High Roller is on for cheers of ${bits} ${bits === 1 ? 'bit' : 'bits'} or more, and every printer has Allow Twitch High Roller prints turned off. Those cheers print as ordinary cheers with plain text.` : '';
    RtRenderYouTube();
    RtRenderImages();
}

// The switch of a printer in a card (printer 1 has its own, which the page moves into its card)
function RtExtraHighRoller(slot) {
    const extra = working.extras[slot - 2];
    const box = RtFocus(h('input', { type: 'checkbox', id: `allow-hr-${slot}`, 'aria-label': `Allow Twitch High Roller prints on printer ${slot}` }), `hr${slot}`);
    box.checked = extra.allowHighRoller;
    box.addEventListener('change', () => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e.allowHighRoller = box.checked; }, true));
    const row = h('div', { class: 'setting hr-row' },
        h('div', null, h('label', { class: 'setting-label', for: `allow-hr-${slot}` }, 'Allow Twitch High Roller prints'), h('div', { class: 'setting-description' }, RT_HIGH_ROLLER_TEXT)),
        h('label', { class: 'switch' }, box, h('span', { class: 'slider' })));
    row.hidden = RtHighRollerBits() === 0;
    return row;
}

// ---- Allow YouTube High Roller prints (3.0.2) -----------------------------------------------------------------------------------------------
// A switch under every printer, next to the one for Twitch: a Super Chat of at least the YouTube High Roller threshold prints its styled message (and the pictures in it) on the printers
// that have it on, and as an ordinary Super Chat on the others. It starts off, for printer 1 and for every printer that is added. It shows while YouTube High Roller threshold (amount) is above 0,
// the way the switch for Twitch shows while Twitch High Roller threshold (bits) is. Printer 1 has the top-level setting allowYouTubeHighRoller, and the printers 2 and up have it in their own entry of
// extraPrinters (the action leaves it out of an entry that has it off, so a missing key is off). The rows have the class yt-row, and RtRenderYouTube shows and hides all of them.
const RT_YOUTUBE_TEXT = 'This printer prints Super Chats of at least the YouTube High Roller threshold with their styled message and the pictures in it. Off prints them as ordinary Super Chats with plain text and no pictures.';

const RtYouTubeKnown = () => !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'allowYouTubeHighRoller');
// The amount as the page shows it now: what is typed in the box when it is a number the page would send, else the amount in use (app.js, YouTubeAmountShown)
const RtYouTubeAmount = () => typeof YouTubeAmountShown === 'function' ? YouTubeAmountShown('youtubeHighRollerAmount') : 0;

function RtRenderYouTube() {
    const on = RtYouTubeAmount() > 0;
    document.querySelectorAll('.yt-row').forEach(el => { el.hidden = !on; });
}

// The switch of a printer in a card (printer 1 has its own, which the page moves into its card)
function RtExtraYouTube(slot) {
    const extra = working.extras[slot - 2];
    const box = RtFocus(h('input', { type: 'checkbox', id: `allow-yt-${slot}`, 'aria-label': `Allow YouTube High Roller prints on printer ${slot}`, 'aria-describedby': `allow-yt-text-${slot}` }), `yt${slot}`);
    box.checked = extra.allowYouTubeHighRoller;
    box.disabled = !RtYouTubeKnown();
    if (box.disabled) box.title = 'The Printer Bot action is older than this dock. Update it to use this setting.';
    box.addEventListener('change', () => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e.allowYouTubeHighRoller = box.checked; }, true));
    const row = h('div', { class: 'setting yt-row' },
        h('div', null, h('label', { class: 'setting-label', for: `allow-yt-${slot}` }, 'Allow YouTube High Roller prints'), h('div', { class: 'setting-description', id: `allow-yt-text-${slot}` }, RT_YOUTUBE_TEXT)),
        h('label', { class: 'switch' }, box, h('span', { class: 'slider' })));
    row.hidden = !(RtYouTubeAmount() > 0);
    return row;
}

// ---- Allow images (3.0.0-beta.9) -----------------------------------------------------------------------------------------------------------
// "Allow images" shows under every printer while at least one image site is on (settings.imageSites is not empty), the way Allow Twitch High Roller prints shows while Twitch High Roller threshold (bits) is above 0.
// High Roller messages are the cheers and, from 3.0.2, the Super Chats that a printer prints as High Roller messages: the pictures of both follow this switch.
// A printer with it off prints a link to a picture as text (or [link], with Hide links), as it does when no site is on. Printer 1 has the top-level setting allowImages, and the printers
// 2 and up have it in their own entry of extraPrinters. The rows have the class img-row, and RtRenderImages shows and hides all of them.
const RT_IMAGES_TEXT = 'Pictures from links in High Roller messages print on this printer. Switch it off to print such links as text on this printer only.';

const RtImagesOn = () => typeof ImageSitesNow === 'function' && ImageSitesNow().length > 0;

function RtRenderImages() {
    const on = RtImagesOn();
    document.querySelectorAll('.img-row').forEach(el => { el.hidden = !on; });
}

// The switch of a printer in a card (printer 1 has its own, which the page moves into its card)
function RtExtraImages(slot) {
    const extra = working.extras[slot - 2];
    const box = RtFocus(h('input', { type: 'checkbox', id: `allow-img-${slot}`, 'aria-describedby': `allow-img-text-${slot}` }), `im${slot}`);
    box.checked = extra.allowImages;
    box.addEventListener('change', () => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e.allowImages = box.checked; }, true));
    const row = h('div', { class: 'setting img-row' },
        h('div', null, h('label', { class: 'setting-label', for: `allow-img-${slot}` }, 'Allow images'), h('div', { class: 'setting-description', id: `allow-img-text-${slot}` }, RT_IMAGES_TEXT)),
        h('label', { class: 'switch' }, box, h('span', { class: 'slider' })));
    row.hidden = !RtImagesOn();
    return row;
}

// ---- Do not cut Hype Trains (3.0.0-beta.7) -------------------------------------------------------------------------------------------------------

const RT_HYPE_TEXT = 'Rules decide where a Hype Train goes. If no rule matches, it goes to the "Print everything else" printer. This box only stops cuts from the first Hype Train receipt to the last. The end of the train also prints on this printer, so that the strip is cut.';
const RT_HYPE_NOTE = "Other receipts that print here during a Hype Train still come out in the middle of the train's receipts.";
const RT_HYPE_BUSY_MS = 1500;
let rtHypeSentAt = 0, rtHypeTimer = 0;

const RtHypeKnown = () => !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'uncutHypeTrain');
const RtHypeOn = (slot) => slot === 1 ? rt$('uncutHypeTrain').checked : !!(working && working.extras[slot - 2] && working.extras[slot - 2].uncutHypeTrain);

// Match TrainDestinations in PbHypeTrain.cs. A conditional rule can pass or fail.
function RtHypeDestinations() {
    if (!working || !working.extras.length) return new Set([1]);
    const { rules, routeAllElse, stopAtFirstMatch } = working.routing;
    const slots = new Set();
    for (const key of ['TwitchHypeTrainStart', 'TwitchHypeTrainUpdate', 'TwitchHypeTrainLevelUp', 'TwitchHypeTrainEnd']) {
        let fallback = true;
        for (const rule of rules) {
            if (!rule.trigger || !RtTriggerMatches(rule.trigger, key) || !RtSetUp(rule.to)) continue;
            slots.add(rule.to);
            if (rule.when.length) continue;
            fallback = false;
            if (stopAtFirstMatch) break;
        }
        if (fallback) slots.add(RtSetUp(routeAllElse) ? routeAllElse : 1);
    }
    return slots;
}

function RtHypeParts(hu) {
    let state = '', warn = false;
    if (hu && hu.active) {
        const when = new Date(hu.since);
        state = `A Hype Train is running${isNaN(when.getTime()) ? '' : ' since ' + when.toLocaleTimeString()}.`;
        if (hu.warn && hu.text) { state += ' ' + (hu.cutReport || hu.text); warn = true; }
    } else if (hu && hu.text) { state = hu.cutReport || hu.text; warn = hu.warn || hu.open > 0; }
    else if (hu && hu.open > 0) {
        state = hu.open === 1 ? '1 Hype Train strip is still open.' : `${hu.open} Hype Train strips are still open.`;
        state += ' Check the paper before using Reset again.';
        warn = true;
    }
    else if (hu) state = 'No Hype Train is running.';
    return { note: RT_HYPE_NOTE, state, warn, button: !!hu, busy: rtHypeSentAt + RT_HYPE_BUSY_MS > Date.now() };
}

function RtHypeClick() {
    rtHypeSentAt = Date.now();
    clearTimeout(rtHypeTimer);
    rtHypeTimer = setTimeout(RtRenderHype, RT_HYPE_BUSY_MS + 50);
    Send('resetHypeTrain');
    RtRenderHype();
}

function RtRenderHype() {
    const destinations = RtHypeDestinations();
    const thermal = [...destinations].filter(slot => RtModeOf(slot) === 'escpos').sort((a, b) => a - b);
    const shared = thermal.find(RtHypeOn);
    const rows = document.querySelectorAll('.hype-row[data-hype-row]');
    let firstChecked, firstVisible;
    for (const row of rows) {
        const slot = Number(row.dataset.hypeRow);
        row.hidden = RtModeOf(slot) !== 'escpos';
        if (row.hidden) continue;
        if ((!firstChecked || slot < firstChecked) && RtHypeOn(slot)) firstChecked = slot;
        if ((!firstVisible || slot < firstVisible) && !row.closest('[hidden]')) firstVisible = slot;
    }
    const hu = pbStatus && pbStatus.hypeUncut;
    const statusSlot = shared || (hu && (hu.active || hu.open > 0 || hu.warn) ? firstChecked || firstVisible || 1 : null);
    const multiSlot = shared || thermal[0] || firstVisible;
    rows.forEach(row => {
        const slot = Number(row.dataset.hypeRow);
        const blocked = !row.hidden && !destinations.has(slot);
        const box = row.querySelector('input');
        box.disabled = !RtHypeKnown() || blocked;
        const description = row.querySelector('.setting-description');
        const multi = destinations.size > 1 && slot === multiSlot;
        const words = RT_HYPE_TEXT + (multi ? ' Hype Trains can print on more than one printer.' : '');
        if (description.textContent !== words) description.textContent = words;

        const el = row.nextElementSibling;
        let parts = slot === statusSlot ? RtHypeParts(hu) : null;
        if (blocked) {
            const warning = !RtSetUp(slot) ? 'Set up this printer before it can print Hype Trains.'
                : working.routing.routeAllElse === slot ? 'Rules already send every Hype Train event to other printers, so none reach "Print everything else".'
                : 'No rule sends Hype Trains here and this is not the "Print everything else" printer.';
            parts = { ...parts, warning };
        }
        const sig = JSON.stringify(parts);
        if (el._hypeSig === sig) return;
        el._hypeSig = sig;
        const focused = el.contains(document.activeElement) ? document.activeElement : null;
        el.replaceChildren();
        el.hidden = !parts;
        if (!parts) { if (focused) RtQueueFocus(el); return; }
        if (parts.warning) el.append(h('p', { class: 'care-text warn' }, parts.warning));
        if (parts.note) el.append(h('p', { class: 'care-text' }, parts.note));
        if (parts.state) el.append(h('p', { class: 'care-text' + (parts.warn ? ' warn' : '') }, parts.state));
        if (parts.button) {
            const button = h('button', { type: 'button', class: 'small-button', 'data-hype-button': 'reset',
                title: 'End the train and request a cut for each open strip. Check the paper at each printer.' }, 'Reset Hype Train');
            button.disabled = parts.busy;
            button.addEventListener('click', RtHypeClick);
            el.append(h('div', { class: 'care-buttons' }, button));
        }
        if (focused) RtQueueFocus(el, focused.dataset.hypeButton === 'reset' && el.querySelector('button'));
    });
}

// The box of a printer in a card, with the block that goes under it (printer 1 has its own, which the page moves into its card)
function RtExtraHype(slot) {
    const extra = working.extras[slot - 2];
    const box = RtFocus(h('input', { type: 'checkbox', id: `uncut-hype-${slot}` }), `hy${slot}`);
    box.checked = extra.uncutHypeTrain;
    box.disabled = !RtHypeKnown();
    if (box.disabled) box.title = 'The Printer Bot action is older than this dock. Update it to use this setting.';
    box.addEventListener('change', () => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e.uncutHypeTrain = box.checked; }, true));
    const row = h('div', { class: 'setting hype-row', 'data-hype-row': String(slot) },
        h('div', null, h('label', { class: 'setting-label', for: `uncut-hype-${slot}` }, 'Do not cut Hype Trains'), h('div', { class: 'setting-description' }, RT_HYPE_TEXT)),
        h('label', { class: 'switch' }, box, h('span', { class: 'slider' })));
    row.hidden = extra.mode !== 'escpos';
    return [row, h('div', { class: 'care care-hype', 'data-hype': String(slot), hidden: '' })];
}

// ---- Letter layout (3.0.0-beta.10) ---------------------------------------------------------------------------------------------------------
// A printer on Letter paper (not thermal output) prints the receipt scaled like an 80 mm roll (the layout of every earlier version) or as a large message: a small picture, the amount,
// the name and the time at the top, the platform logo at the bottom, and the whole space between for the message and its pictures. Printer 1 has the top-level setting letterLayout,
// and the printers 2 and up have it in their own entry of extraPrinters. The row shows exactly where the print profile row shows its Letter paper (RtIsLetter), also for the preview.

const RtLayoutKnown = () => !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'letterLayout');

// The row of a printer in a card (printer 1 has its own, which the page moves into its card). A value that is not one of the two texts shows as scaled and is sent as scaled.
function RtExtraLayout(slot) {
    const extra = working.extras[slot - 2];
    const select = RtFocus(RtSelect(RT_LAYOUTS.map(l => [l, RT_LAYOUT_NAMES[l]]), RtLayoutOf(extra.letterLayout), { id: `letter-layout-${slot}`, 'aria-describedby': `letter-layout-text-${slot}` }), `ly${slot}`);
    select.disabled = !RtLayoutKnown();
    if (select.disabled) select.title = 'The Printer Bot action is older than this dock. Update it to use this setting.';
    select.addEventListener('change', () => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e.letterLayout = RtLayoutOf(select.value); }, true));
    return h('div', { class: 'setting letter-layout-row' },
        h('div', null, h('label', { class: 'setting-label', for: `letter-layout-${slot}` }, 'Letter layout'), h('div', { class: 'setting-description', id: `letter-layout-text-${slot}` }, RT_LAYOUT_TEXT)),
        select);
}

// ---- Image fit (3.0.0) ---------------------------------------------------------------------------------------------------------------------
// How a picture in a message is set in the space that the large layout gives it: fill (covers the space and is cropped at the edges), fit (all of it is in the space, so the space can have
// margins) or stretch (exactly the size of the space, so it can look squashed or stretched). It matters for a printer whose layout is Large message on Letter paper, so the row shows there
// (and on a 4 x 6 in card) and nowhere else, and it follows the choice of the Letter layout at once, also while that choice waits for its save. A hidden row keeps its value. Printer 1 has the
// top-level setting letterImageFit, and the printers 2 and up have it in their own entry of extraPrinters.

const RT_FIT_INTRO = 'How a picture in a High Roller message is set in the space that the large layout, or a 4 x 6 in card, gives it. Every other receipt on a card is the receipt of an 80 mm roll made as large as the card allows, and Image fit does not change it. Fit is the default.';
const RT_FIT_OPTIONS = [
    ['Fill:', 'the picture is scaled until it covers all of the space and keeps its proportions, so what does not fit is cropped at the edges.'],
    ['Fit:', 'the picture is scaled until all of it fits in the space and keeps its proportions, so the space can have empty margins.'],
    ['Stretch:', 'the picture is scaled to exactly the size of the space, so nothing is cropped and there are no margins, but the picture can look squashed or stretched.'],
];
// The words under the select: one short line for the sentence and one for each of the three options, with one space between the lines, so that the text is one block of words
// (index.html holds the same words for printer 1, and the dock tests compare both with the text of the owner)
function RtFitWords() {
    const kids = [h('span', { class: 'fit-line' }, RT_FIT_INTRO)];
    for (const [name, words] of RT_FIT_OPTIONS) kids.push(' ', h('span', { class: 'fit-line' }, h('b', null, name), ' ' + words));
    return kids;
}

const RtFitKnown = () => !!pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, 'letterImageFit');

// The row of a printer in a card (printer 1 has its own, which the page moves into its card). A value that is not one of the three texts shows as fit and is sent as fit.
function RtExtraFit(slot) {
    const extra = working.extras[slot - 2];
    const select = RtFocus(RtSelect(RT_FITS.map(f => [f, RT_FIT_NAMES[f]]), RtFitOf(extra.letterImageFit), { id: `image-fit-${slot}`, 'aria-describedby': `image-fit-text-${slot}` }), `if${slot}`);
    select.disabled = !RtFitKnown();
    if (select.disabled) select.title = 'The Printer Bot action is older than this dock. Update it to use this setting.';
    select.addEventListener('change', () => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e.letterImageFit = RtFitOf(select.value); }, true));
    return h('div', { class: 'setting image-fit-row' },
        h('div', null, h('label', { class: 'setting-label', for: `image-fit-${slot}` }, 'Image fit'), h('div', { class: 'setting-description', id: `image-fit-text-${slot}` }, ...RtFitWords())),
        select);
}

function RtExtraMore(slot) {
    const extra = working.extras[slot - 2];
    const edit = (key, value, rebuild) => RtEdit(w => { const e = RtExtraAt(w, slot); if (e) e[key] = value; }, rebuild);
    const rows = [];
    if (RtIsSticker(extra)) return RtExtraSticker(slot, extra, edit);                       // 3.2.0: a sticker printer has rows of its own, and none of a roll
    const letter = RtIsLetter(extra), card = RtIsCard(extra);
    const pages = RtPapersOf(extra, slot);                                                    // 3.2.0-beta.3: the pages it prints, its own and its rules'
    const width = RtFocus(RtSelect([['80', '80 mm'], ['58', '58 mm'], ['letter', 'Letter (8.5 x 11 in)', extra.mode === 'escpos'], ['4x6', '4 x 6 in card (landscape)', extra.mode === 'escpos']], letter ? 'letter' : card ? '4x6' : (extra.paperWidthMm >= 70 ? '80' : '58'), { 'aria-label': 'Default paper size' }), `w${slot}`);
    width.addEventListener('change', () => {
        if (width.value === 'letter' || width.value === '4x6') edit('paperSize', width.value, true);
        else RtEdit(w => { const e = RtExtraAt(w, slot); if (e) { e.paperSize = 'roll'; e.paperWidthMm = parseInt(width.value, 10); } }, true);
    });
    rows.push(RtRow('Default paper size', RT_PAPER_TEXT, width));                      // 3.2.0-beta.6: Paper size until then (a rule can choose another paper)
    rows.push(RtExtraOutput(slot, extra));
    if (pages.size > 0 && extra.mode === 'windows') {                     // color is for the Windows printer driver: a thermal printer cannot print it
        const profile = RtFocus(RtSelect(RT_PROFILES.map(p => [p, RT_PROFILE_NAMES[p]]), extra.printProfile, { 'aria-label': 'Print profile' }), `r${slot}`);
        profile.addEventListener('change', () => edit('printProfile', profile.value, true));
        rows.push(RtRow('Print profile', RT_PROFILE_TEXT, profile));
    }
    if (pages.has('letter')) rows.push(RtExtraLayout(slot));      // the layout of a Letter page: Windows printer driver or preview (a thermal printer has no Letter paper)
    if ((pages.has('letter') && RtLayoutOf(extra.letterLayout) === 'message') || pages.has('4x6')) rows.push(RtExtraFit(slot));  // how a picture is set in the large layout, and on a card (3.2.0-beta.2): only where one of them is on
    if (pages.size > 0 && extra.mode === 'windows' && RtTrayKnown()) {       // 3.2.0-beta.3: the tray of its driver that a page is taken from (after Image fit: the rows before keep their order)
        const tray = RtFocus(h('select', { 'aria-label': 'Tray' }), `tr${slot}`);
        RtFillTraySelect(tray, slot, extra.paperTray, RT_TRAY_DEFAULT);
        tray.addEventListener('change', () => edit('paperTray', RtTrayClean(tray.value), true));
        rows.push(RtRow('Tray', RT_TRAY_TEXT, tray));
    }
    rows.push(h('div', { class: 'receipt-logo', 'data-logo-slot': String(slot), hidden: '' }));
    if (!RtIsColor(extra)) {                                      // a color print has no shading
        const dither = RtFocus(RtSelect(RT_DITHERS.map(d => [d, RT_DITHER_NAMES[d]]), extra.dither, { 'aria-label': 'Picture style' }), `d${slot}`);
        dither.addEventListener('change', () => edit('dither', dither.value, true));
        rows.push(RtRow('Picture style', 'How avatars are turned into black and white', dither));
    }
    if (extra.mode === 'escpos') {
        const cut = RtFocus(RtSelect(RT_CUTS.map(c => [c, RT_CUT_NAMES[c]]), extra.cut, { 'aria-label': 'Paper cut' }), `u${slot}`);
        cut.addEventListener('change', () => edit('cut', cut.value, true));
        rows.push(RtRow('Paper cut', '', cut));
        const feed = RtFocus(h('input', { type: 'number', min: '0', max: '400', step: '10', 'aria-label': 'Extra feed before cut' }), `f${slot}`);
        feed.value = extra.feedDots;
        feed.addEventListener('change', () => {
            let v = parseInt(feed.value, 10);
            if (!(v > 0)) v = 0;
            if (v > 400) v = 400;
            feed.value = v;
            edit('feedDots', v, false);
        });
        rows.push(RtRow('Extra feed before cut', 'Raise this if the cut clips the last line', feed));
    }
    return rows;
}

// Sticker output uses tape instead of a roll or page.
function RtExtraSticker(slot, extra, edit) {
    const rows = [RtExtraOutput(slot, extra)];
    const tape = RtFocus(RtSelect(RT_VC_TAPES.map(t => [String(t), RT_VC_TAPE_NAMES[t]]), String(extra.vcTapeMm), { 'aria-label': 'Tape' }), `vt${slot}`);
    tape.addEventListener('change', () => edit('vcTapeMm', RtVcTapeOf(tape.value), true));
    rows.push(RtRow('Tape', RT_VC_TAPE_TEXT, tape));
    const quality = RtFocus(RtSelect(RT_VC_QUALITIES.map(q => [q, RT_VC_QUALITY_NAMES[q]]), extra.vcQuality, { 'aria-label': 'Quality' }), `vq${slot}`);
    quality.addEventListener('change', () => edit('vcQuality', quality.value === 'normal' ? 'normal' : 'vivid', true));
    rows.push(RtRow('Quality', RT_VC_QUALITY_TEXT, quality));
    const cut = RtFocus(RtSelect(RT_VC_CUTS.map(c => [c, RT_VC_CUT_NAMES[c]]), extra.vcCut, { 'aria-label': 'Sticker cut' }), `vu${slot}`);
    cut.addEventListener('change', () => edit('vcCut', RT_VC_CUTS.includes(cut.value) ? cut.value : 'full', true));
    rows.push(RtRow('Sticker cut', RT_VC_CUT_TEXT, cut));
    // 3.2.1: the longest High Roller sticker, as Extra feed before cut is set: the box shows what is saved (empty for none)
    const max = RtFocus(h('input', { type: 'number', min: String(RT_VC_MAX_MIN), max: String(RT_VC_MAX_MAX), step: '1', placeholder: 'None', 'aria-label': 'Maximum sticker length (mm)' }), `vm${slot}`);
    max.value = extra.vcMaxMm > 0 ? extra.vcMaxMm : '';
    max.addEventListener('change', () => {
        const v = RtVcMaxOf(max.value);
        max.value = v > 0 ? v : '';
        edit('vcMaxMm', v, false);
    });
    rows.push(RtRow('Maximum sticker length (mm)', RT_VC_MAX_TEXT, max));
    return rows;
}

function RtMoreHint(slot) {
    const cfg = slot === 1 ? Rt1Config() : working.extras[slot - 2];
    if (RtIsSticker(cfg)) return `${RtPaperText(cfg, slot)} \xB7 ${RT_MODE_SHORT.vc500w} (${RT_VC_CONNECTION_NAMES[cfg.vcConnection] || 'Wi-Fi'}) \xB7 ${RT_VC_QUALITY_NAMES[cfg.vcQuality] || 'Vivid'}`;
    return `${RtPaperText(cfg, slot)} \xB7 ${RT_MODE_NAMES[cfg.mode] || cfg.mode} \xB7 ${RtIsColor(cfg) ? RT_PROFILE_NAMES.color : (RT_DITHER_NAMES[cfg.dither] || cfg.dither)}`;
}

// The number of rules that send to each printer, by printer number
function RtRuleCounts() {
    const counts = new Array(2 + working.extras.length).fill(0);
    for (const r of working.routing.rules) if (r.to >= 1 && r.to < counts.length) counts[r.to] += 1;
    return counts;
}

// The facts of a collapsed card, after the name: the paper, the output and the rules. The output is left out for the preview mode, which the name already says.
function RtFacts(slot, counts) {
    const extra = slot === 1 ? Rt1Config() : working.extras[slot - 2];       // printer 1 has controls of its own
    const n = counts[slot] || 0;
    const parts = [RtPaperText(extra, slot)];
    if (extra.mode !== 'png') parts.push(RtIsSticker(extra) ? `${RT_MODE_SHORT.vc500w} (${RT_VC_CONNECTION_NAMES[extra.vcConnection] || 'Wi-Fi'})` : (RT_MODE_SHORT[extra.mode] || extra.mode));
    if (RtIsPage(extra) && extra.mode === 'windows') parts.push(RtIsColor(extra) ? 'color' : 'black and white');
    if (extra.mode === 'windows' && extra.paperTray && RtPapersOf(extra, slot).size > 0) parts.push(extra.paperTray);       // 3.2.0-beta.3
    parts.push(n === 0 ? 'no rules' : n === 1 ? '1 rule' : `${n} rules`);
    return parts.join(' \xB7 ');
}

function RtProblemMarker(problem) {
    return h('span', { class: 'printer-card-problem' + (problem.hard ? '' : ' soft'), title: problem.text }, 'Needs attention');
}

// The head of a card: the title (a button that opens and closes the card), the name, the facts of a collapsed card, the marker of a problem,
// and the tag and Remove. Remove is hidden while the card is collapsed, and printer 1 has none.
function RtBuildHead(slot, counts) {
    const open = RtIsOpen(slot);
    const head = h('div', { class: 'printer-card-head' });
    const title = h('h3', { class: 'printer-card-title' });
    const toggle = RtFocus(h('button', { type: 'button', class: 'printer-card-toggle', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': `printer-content-${slot}` }, `Printer ${slot}`), `tg${slot}`);
    toggle.addEventListener('click', () => RtToggle(slot));
    title.append(toggle);
    head.append(title, h('span', { class: 'printer-card-name muted' }, RtCardName(slot)));
    head.append(h('span', { class: 'printer-card-facts muted' }, RtFacts(slot, counts)));
    const problem = RtCardProblem(slot);
    if (problem) head.append(RtProblemMarker(problem));
    // The tag and Remove are one group. When the line is too short for the title, the name and the group, the group goes to the next line as a whole.
    const tools = h('div', { class: 'printer-card-tools' });
    if (working.routing.routeAllElse === slot) tools.append(h('span', { class: 'printer-card-else' }, 'Everything else'));
    if (slot > 1) {
        const shown = RtRemoveKey(slot);
        const armed = rtArmed === slot && rtArmedPrinter === shown;
        const remove = RtFocus(h('button', { type: 'button', class: 'small-button printer-card-remove' + (armed ? ' confirming' : ''), 'aria-label': `Remove printer ${slot}` }, armed ? 'Sure? Remove' : 'Remove'), `rp${slot}`);
        remove.addEventListener('click', () => {
            if (shown !== RtRemoveKey(slot) || restoreSent) return;
            if (armed && rtArmed === slot && rtArmedPrinter === shown) {
                if (Date.now() - rtArmedAt < RT_CONFIRM_MIN_MS) return;
                rtArmed = 0; clearTimeout(rtArmTimer); RtRemovePrinter(slot, shown); return;
            }
            rtArmed = slot;
            rtArmedPrinter = shown;
            rtArmedAt = Date.now();
            rtFocusKey = `rp${slot}`;
            clearTimeout(rtArmTimer);
            rtArmTimer = setTimeout(() => { rtArmed = 0; RtBuild(); }, 5000);
            RtBuild();
        });
        tools.append(remove);
    }
    if (tools.children.length > 0) head.append(tools);
    return head;
}

// The content of a card: the settings of the printer (3.2.0-beta.5: its rules are in the rules section). It is built when the card is first open.
function RtBuildContent(slot) {
    const frag = document.createDocumentFragment();
    const body = h('div', { class: 'printer-body' });
    const more = h('details', { class: 'advanced printer-more', 'data-more': String(slot) });
    more.addEventListener('toggle', () => { if (more.open) RtRenderLogos(); });
    const hint = h('span', { class: 'printer-more-hint muted' }, RtMoreHint(slot));
    more.append(h('summary', null, 'Paper and output', hint));
    const moreBody = h('div', { class: 'printer-more-body' });
    if (slot === 1) {
        rt$('printer-one-main').hidden = false;
        rt$('printer-one-more').hidden = false;
        rt$('printer-one-hr').hidden = false;
        body.append(rt$('printer-one-main'));
        moreBody.append(rt$('printer-one-more'));
    } else {
        body.append(RtExtraPrinterRow(slot));
        body.append(RtOutboxBlock(slot));                                // 3.3.0-beta.1: what waits for it in the print queue, first: it is what to fix
        body.append(h('div', { class: 'printer-care' }, RtCareBlock(slot), RtQueueBlock(slot)));
        for (const row of RtExtraMore(slot)) moreBody.append(row);
    }
    more.append(moreBody);
    body.append(more);
    if (slot === 1) body.append(rt$('printer-one-hr'));
    else { body.append(RtExtraHighRoller(slot)); body.append(RtExtraYouTube(slot)); body.append(RtExtraImages(slot)); }
    if (slot > 1) for (const el of RtExtraHype(slot)) body.append(el);
    frag.append(body);

    // 3.2.0-beta.5: the rules of the printer, and the printer for everything else, are in the rules section (RtBuildRules, RtBuildElse). What they mean for this printer stays
    // on its card, in a note at its foot, as the rules part of the card said it until then (the owner: everything of the card but the rules stays)
    const ready = RtSetUp(slot), rest = working.routing.routeAllElse === slot, own = working.routing.rules.some(r => r.to === slot);
    let note = '', warn = false;
    if (!ready && rest) { note = RtSetUp(1) ? 'Choose a printer first. Until then, everything else prints on printer 1.' : RtFallbackWarning(slot); warn = true; }
    else if (!ready && RtMissingAddress(RtConfigOf(slot))) { note = 'Choose a Wi-Fi address to use this printer in rules.'; warn = true; }
    else if (!ready) { note = 'Choose a printer first. A printer that is not set up takes no receipts.'; warn = true; }
    else if (!own && rest) note = 'No rules. This printer prints everything the other printers do not take.';
    else if (!own) { note = 'No rules, so nothing prints here. Add a rule for it under Rules, or choose it for everything else.'; warn = true; }
    else if (rest) note = 'This printer also prints every event that no rule names.';
    if (note) frag.append(h('p', { class: 'routing-empty' + (warn ? ' warn' : '') }, note));
    return frag;
}

function RtFillContent(rec, slot) {
    rec.content.append(RtBuildContent(slot));
    rec.built = true;
    if (slot === 1) rtMoved = true;                   // the rows of printer 1 are in this card now
}

// Makes the card of a printer. The old card of the number (when there is one) gives its "Paper and output" back to the new one as it was left.
function RtMakeCard(slot, sig, old, counts) {
    if (slot === 1 && rtMoved) {
        RtReturnPrinterOne();                             // the rows of printer 1 go back to their place, so that the card that is thrown away does not take them along
        rtMoved = false;
    }
    let moreOpen = null;
    if (old && old.built) { const d = old.el.querySelector('details[data-more]'); if (d) moreOpen = d.open; }
    const open = RtIsOpen(slot);
    const el = h('section', { class: 'printer-card' + (open ? '' : ' collapsed'), 'data-slot': String(slot) });
    el.append(RtBuildHead(slot, counts));
    const content = h('div', { class: 'printer-card-content', id: `printer-content-${slot}` });
    content.hidden = !open;
    el.append(content);
    const rec = { el, sig, content, built: false };
    if (open) {
        RtFillContent(rec, slot);
        if (moreOpen !== null) { const d = el.querySelector('details[data-more]'); if (d) d.open = moreOpen; }
    }
    return rec;
}

// Opens or closes a card. Nothing is built again: a card that is opened for the first time builds its content.
function RtToggle(slot) {
    const rec = rtRecs.get(slot);
    if (!rec) return;
    const open = !RtIsOpen(slot);
    RtSetOpen(slot, open);
    RtApplyOpen(rec, slot);
    RtSyncPrinterSelects();
    if (open) { RtRenderCare(); RtRenderQueue(); RtRenderOutbox(); RtRenderLogos(); }
    RtRenderToolbar();
}

function RtApplyOpen(rec, slot) {
    const open = RtIsOpen(slot);
    rec.el.classList.toggle('collapsed', !open);
    const toggle = rec.el.querySelector('.printer-card-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    rec.content.hidden = !open;
    if (open && !rec.built) RtFillContent(rec, slot);
    if (!open && rtArmed === slot) { rtArmed = 0; clearTimeout(rtArmTimer); RtBuild(); }      // a card that is closed is not waiting for a second click on Remove
}


// ---- the section ---------------------------------------------------------------------------------------------------------------------

// What a card is made from: its printer, whether it is the printer for everything else, what the action says about it, the papers its rules name (3.2.0-beta.5: they decide rows
// of the card, RtExtraMore; the rules themselves are in the rules section) and how many rules choose it (its line of facts, and its note when there is none), and the few numbers that decide a row. A card is made again only when this text differs. The lists of
// printers are not part of it: they are filled in place.
function RtCardSig(slot, papersBySlot, counts) {
    const info = RtPrinterInfo(slot);
    return JSON.stringify([
        slot, slot > 1 ? working.extras[slot - 2] : 0, working.routing.routeAllElse === slot, papersBySlot.get(slot) || [], counts[slot] || 0,
        (slot === 1 || working.routing.routeAllElse === slot) && RtSetUp(1),
        info ? [info.name, info.note] : 0, // RtRefreshWords updates the queue warning in place, keeping the printer and output menus open.
        slot > 1 && RtOutputAllowed(working.extras[slot - 2], 'png', slot),
        rtArmed === slot && rtArmedPrinter === RtRemoveKey(slot), RtLayoutKnown(), RtFitKnown(), RtYouTubeKnown(),
    ]);
}

// Puts the cards in the list in this order. A card that is already there stays where it is (it keeps its focus and its content).
function RtSyncChildren(parent, wanted) {
    const keep = new Set(wanted);
    for (let n = parent.firstChild; n;) { const next = n.nextSibling; if (!keep.has(n)) parent.removeChild(n); n = next; }
    let ref = parent.firstChild;
    for (const el of wanted) {
        if (ref === el) { ref = ref.nextSibling; continue; }
        parent.insertBefore(el, ref);
    }
}

// Card 1 moves its original controls. Other cards create replacements with the same keys.
// Only repair focus lost during this build. A live control or another focus owner wins.
function RtRestoreCardFocus(active, slot) {
    const key = rtFocusKey || (slot && active?.dataset.k);
    rtFocusKey = '';
    if (!active || active === document.body || (!slot && !key)) return;
    const current = document.activeElement;
    if (current && current !== document.body &&
        (current !== active || (!current.disabled && !current.closest('[hidden]')))) return;
    const next = key ? document.querySelector(`#printers-multi [data-k="${key}"]`) : active;
    if (next?.isConnected && !next.disabled && !next.closest('[hidden]')) {
        next.focus({ preventScroll: next === active });
        if (document.activeElement === next) return;
    }
    if (!slot) return;
    const card = rtRecs.get(slot)?.el;
    const toggle = card && !card.hidden && card.querySelector('.printer-card-toggle');
    (toggle || document.querySelector('#printer-cards .printer-card:not([hidden]) .printer-card-toggle') ||
        rt$(rtRecs.size ? 'cards-find' : 'printer')).focus();
}

function RtBuild() {
    if (!working || !pbStatus) return;
    const active = document.activeElement;
    const slotBeforeBuild = Number(active?.closest?.('.printer-card')?.dataset.slot) || (active?.closest?.('#printers-single') ? 1 : 0);
    rtOneHeld = rt$('paperWidthMm') ? Rt1Config() : null;               // 3.2.0-beta.4: before a card takes printer 1's controls out of the document
    const multi = working.extras.length > 0;
    const single = rt$('printers-single'), many = rt$('printers-multi');
    many.hidden = !multi;
    rt$('add-printer-row').hidden = multi;
    const limits = RtLimits();
    rt$('add-printer-description').textContent = `Print on up to ${limits.printers} printers at once, and choose which events print where.`;

    // the rows of printer 1 are in its card, or back in their place
    if (!multi) {
        if (rtMoved) { RtReturnPrinterOne(); rtMoved = false; }
        rt$('printer-one-main').hidden = false;
        rt$('printer-one-more').hidden = false;
        rt$('printer-one-hr').hidden = false;
        rt$('printer-cards').replaceChildren();
        rtRecs.clear();
        rtRuleRecs.clear();                      // 3.2.0-beta.5: one printer has no rules
        rt$('rule-list').replaceChildren();
        rtDefaultOpen = null;                    // the next list of printers decides again whether its cards start open
        RtSyncPrinterSelects();
        RtRenderTestTargets();
        RtRenderCare();
        RtRenderQueue();
        RtRenderOutbox();
        RtRenderHype();
        RtRenderPaper1();
        RtRenderHighRoller();
        RtRestoreCardFocus(active, slotBeforeBuild);
        return;
    }
    if (rtDefaultOpen === null) rtDefaultOpen = working.extras.length <= RT_OPEN_CARDS;
    const count = 1 + working.extras.length;
    const papersBySlot = new Map();                                     // 3.2.0-beta.5: the papers the rules of each printer name (RtCardSig)
    for (const r of working.routing.rules) if (r.paperSize) { const list = papersBySlot.get(r.to) || []; if (!list.includes(r.paperSize)) list.push(r.paperSize); papersBySlot.set(r.to, list.sort()); }
    const counts = RtRuleCounts();
    const wanted = [];
    for (let slot = 1; slot <= count; slot++) {
        const sig = RtCardSig(slot, papersBySlot, counts);
        let rec = rtRecs.get(slot);
        if (!rec || rec.sig !== sig) { rec = RtMakeCard(slot, sig, rec, counts); rtRecs.set(slot, rec); }
        wanted.push(rec.el);
    }
    for (const slot of Array.from(rtRecs.keys())) if (slot > count) rtRecs.delete(slot);
    RtSyncChildren(rt$('printer-cards'), wanted);
    // The rows of printer 1 belong in its card. While that card is closed and has never been opened they wait where they were, so they are kept out of sight (the controls
    // stay, and the status still fills them in).
    rt$('printer-one-main').hidden = !rtMoved;
    rt$('printer-one-more').hidden = !rtMoved;
    rt$('printer-one-hr').hidden = !rtMoved;
    RtBuildRules(limits);                                               // 3.2.0-beta.5: the rules section, with the cards in the page

    // below the cards
    const canAdd = working.extras.length < limits.printers - 1;
    const addButton = rt$('add-printer-button-multi');
    const reason = `Printer Bot takes up to ${limits.printers} printers. Remove one to add another.`;
    addButton.disabled = !canAdd;
    if (canAdd) addButton.removeAttribute('title'); else addButton.title = reason;
    rt$('add-printer-row-multi').hidden = false;
    rt$('add-printer-note').textContent = canAdd ? `Up to ${limits.printers} printers.` : reason;
    RtSyncPrinterSelects();
    RtBuildElse();
    RtRulesHeading();
    RtBuildCheck();
    RtRenderTestTargets();
    RtRenderToolbar();
    RtRenderCare();
    RtRenderQueue();
    RtRenderOutbox();
    RtRenderHype();
    RtRenderPaper1();
    RtRenderHighRoller();
    RtRestoreCardFocus(active, slotBeforeBuild);
}

// Fill all built cards together, including printer 1 when it is alone.
function RtSyncPrinterSelects() {
    if (!working) return;
    const used = RtNamesInUse();
    const addresses = RtPrinterAddresses();
    RtFillPrinterSelect(rt$('printer'), 1, used, addresses);
    for (const [slot, rec] of rtRecs) {
        if (slot < 2 || !rec.built || !working.extras[slot - 2]) continue;
        const select = rec.el.querySelector(`select[data-k="p${slot}"]`);
        if (select) RtFillPrinterSelect(select, slot, used, addresses);
    }
}

function RtFallbackWarning(slot) {
    if (!RtSetUp(1)) return 'Receipts for everything else wait on printer 1. Choose a Wi-Fi address or another printer for everything else.';
    return `Printer ${slot} is not set up, so everything else prints on printer 1 until you choose a printer for it.`;
}

function RtBuildElse() {
    const count = 1 + working.extras.length;
    const items = [];
    for (let slot = 1; slot <= count; slot++) items.push([String(slot), RtPickLabel(slot), !RtSetUp(slot)]);
    const value = String(working.routing.routeAllElse);
    const select = rt$('route-else');
    const sig = JSON.stringify([items, value]);
    if (sig !== rtElseSig) { rtElseSig = sig; RtSetOptions(select, items, value); }
    const rest = working.routing.routeAllElse;
    const warning = rt$('route-else-warning');
    warning.hidden = RtSetUp(rest);
    warning.textContent = warning.hidden ? '' : RtFallbackWarning(rest);
}

// The words under the rules change as the person types, without building the cards again
function RtRefreshWords() {
    RtRenderPaper1();
    RtRenderHighRoller();
    RtRenderHype();
    if (!working) return;
    document.querySelectorAll('#rule-list .rule-summary').forEach(p => {
        const rule = working.routing.rules[parseInt(p.getAttribute('data-rule'), 10)];
        if (!rule) return;
        const problem = RtRuleProblem(rule);
        p.textContent = RtRuleLine(rule);
        p.classList.toggle('warn', !!problem);
        p.closest('.rule').classList.toggle('unfinished', !!problem);
    });
    if (working.extras.length) RtRulesHeading();
    document.querySelectorAll('#printer-cards .printer-more-hint').forEach(s => { s.textContent = RtMoreHint(parseInt(s.closest('details').getAttribute('data-more'), 10)); });
    const counts = RtRuleCounts();
    for (const [slot, rec] of rtRecs) {
        const head = rec.el.firstChild;
        if (!head) continue;
        const name = head.querySelector('.printer-card-name');
        if (name) name.textContent = RtCardName(slot);
        const facts = head.querySelector('.printer-card-facts');
        if (facts && (slot === 1 || working.extras[slot - 2])) facts.textContent = RtFacts(slot, counts);
        const problem = RtCardProblem(slot);
        const marker = head.querySelector('.printer-card-problem');
        if (!problem && marker) marker.remove();
        else if (problem && !marker) (facts || name).after(RtProblemMarker(problem));
        else if (problem) { marker.title = problem.text; marker.classList.toggle('soft', !problem.hard); }
    }
    RtRenderCare();
    RtRenderQueue();
    RtRenderOutbox();
}

// A control edited in place can retain the old render signature. Invalidate
// the signatures but keep the records so open details and focus survive.
function RtRepaintLists() {
    if (!working) return;
    for (const rec of rtRecs.values()) rec.sig = null;
    for (const rec of rtRuleRecs.values()) rec.sig = null;
    rtFocusKey = document.activeElement?.getAttribute?.('data-k') || '';
    rtElseSig = '';
    rt$('allMatches').checked = !working.routing.stopAtFirstMatch;
    RtBuild();
    RtRefreshWords();
}

// Called with every status. Takes the action's printers and rules when nothing of the person's is waiting.
function PrintersRender(s, reverted = false) {
    // An answer after timeout settles this send even if the action refused
    // it. Never merge a rejected edit into the next unrelated change.
    if (rtLate?.check && rtLate.check === s.restoreCheck) {
        rtLate = null;
        reverted = !KeepSettingDraft('routing');
    }
    // 3.4.0-beta.4 (FU2.1): a late send of the printers that this status carries is no longer kept
    RtLateSeen(s.settings);
    const supported = hasOwn(s.settings, 'extraPrinters') && hasOwn(s.settings, 'routing');
    for (const id of ['add-printer-button', 'add-printer-button-multi']) {
        rt$(id).disabled = !supported;
        if (supported) rt$(id).removeAttribute('title'); else rt$(id).title = 'The Printer Bot action is older than this dock. Update it to use more than one printer.';
    }
    if (!supported) { working = RtReadConfig({}); RtBuild(); RtRenderPaper1(); RtRenderHighRoller(); return; }
    const incoming = RtReadConfig(s.settings);
    const active = document.activeElement;
    if (reverted && !RtWaiting()) {
        // A blank rule is omitted from the save. A cleared condition sends
        // its last complete rule instead. If the saved lists still match,
        // keep those drafts under the usual focus and rendering rules.
        // Complete edits may still need a redraw after normalization.
        const unfinished = working && working.routing.rules.some(rule => RtRuleProblem(rule));
        if (!unfinished || RtCanon(working) !== RtCanon(incoming)) {
            working = incoming;
            RtRepaintLists();
            return;
        }
    }
    // Printer and Output follow the latest status even while their lists have focus.
    const picking = active && (active.classList.contains('printer-usb-yes') ||
        active.tagName === 'SELECT' && (active.id === 'printer' || active.id === 'mode' || /^[pm]\d+$/.test(active.dataset.k)));
    // Route Check edits an example, so focus there must never pin the rule list to an old status.
    const typing = !picking && !!active && !!active.closest && !!active.closest('#printers-multi') &&
        !active.closest('#printers-toolbar, #rules-title, #route-check, .printer-card-toggle, .printer-care') &&
        /^(INPUT|SELECT|BUTTON)$/.test(active.tagName);
    if (working === null || (!RtWaiting() && !typing && RtCanon(working) !== RtCanon(incoming))) working = incoming;
    if (typing && rtRecs.size > 0) { RtSyncPrinterSelects(); RtBuildCheck(); }
    else RtBuild();
    RtRefreshWords();
}

// Printer 1's output, paper or tray changed in its rows. 3.2.0-beta.4: its card is built again when that changes what its rules show (RtCardSig), and the control the person used keeps
// the focus: it is one of printer 1's rows, which the new card takes over as they are (moving it took the focus away).
function PrintersUpdateMore() {
    if (!working) return;
    const used = document.activeElement;
    RtBuild();
    if (used && used !== document.body && used.isConnected && document.activeElement !== used) used.focus({ preventScroll: true });
    RtRefreshWords();
}


// ---- the toolbar above many cards -----------------------------------------------------------------------------------------------

// Shown with more than five extra printers: open all, close all, a box that finds a printer by its number or its name, and how many printers need a look
function RtRenderToolbar() {
    const bar = rt$('printers-toolbar');
    const show = !!working && working.extras.length > RT_OPEN_CARDS;
    bar.hidden = !show;
    if (!show) { rt$('cards-find').value = ''; RtApplyFilter(); return; }          // without the box no card stays hidden by a word that was typed in it
    let needing = 0;
    for (const slot of rtRecs.keys()) if (RtCardProblem(slot)) needing++;
    const line = rt$('cards-attention');
    line.hidden = needing === 0;
    line.textContent = needing === 1 ? '1 printer needs attention' : `${needing} printers need attention`;
    RtApplyFilter();
}

function RtApplyFilter() {
    const query = rt$('cards-find').value.trim().toLowerCase();
    let shown = 0;
    for (const [slot, rec] of rtRecs) {
        const hit = !query || (/^[0-9]+$/.test(query) && slot === parseInt(query, 10)) || RtPrinterName(slot).toLowerCase().includes(query) || RtCardName(slot).toLowerCase().includes(query);
        rec.el.hidden = !hit;
        if (hit) shown++;
    }
    rt$('cards-none').hidden = shown > 0 || !query;
}

function RtSetAllOpen(open) {
    if (!working) return;
    RtLoadOpenState();
    for (let slot = 1; slot <= 1 + working.extras.length; slot++) rtOpenState[String(slot)] = open;
    RtSaveOpenState();
    for (const [slot, rec] of rtRecs) RtApplyOpen(rec, slot);
    RtSyncPrinterSelects();
    if (open) { RtRenderCare(); RtRenderQueue(); RtRenderOutbox(); RtRenderLogos(); }
    RtRenderToolbar();
}


// ---- the Test card and the status ---------------------------------------------------------------------------------------------

let rtTestKeys = [];
let rtTestQueue = '';

function RtTestKey(slot, c) {
    return (slot === 1 ? 'n1' : c.id || '') + ':' + RtPrinterIdentity(c);
}

// The saved queue can be missing. Keep its name in RtTestKey, but bind the
// actual send to the fallback shown by Windows. An edit has no new reading yet.
function RtTestFirstQueue(one) {
    if (Protected('printer')) return one.printer;
    const info = RtPrinterInfo(1);
    return info?.auto || !one.printer ? info?.name || '' : one.printer;
}

// Capture the identities on the form before saving the edits that accompany a sample.
// All and Follow the rules must also reject a printer added by another dock.
function RtTestTargets() {
    const one = RtPickConfig(1);
    const cards = [one, ...(working?.extras || [])];
    const resolved = RtTestFirstQueue(one);
    if (rtTestKeys.length && resolved !== rtTestQueue) return null;
    const targets = [resolved];
    for (const [index, card] of cards.entries()) {
        const key = RtTestKey(index + 1, card);
        if (rtTestKeys.length && key !== rtTestKeys[index]) return null;
        targets.push(card.mode + ':' + key);
    }
    return rtTestKeys.length && cards.length !== rtTestKeys.length ? null : JSON.stringify(targets);
}

function RtRenderTestTargets() {
    const row = rt$('test-printers-row');
    const multi = !!working && working.extras.length > 0;
    rt$('test-rules-row').hidden = !multi;                 // with one printer there is nothing for the rules to choose
    const select = rt$('test-printers');
    select.disabled = multi && rt$('test-rules').checked;
    const queue = RtTestFirstQueue(RtPickConfig(1));
    const items = [], keys = [];
    for (let slot = 1; slot <= 1 + (working?.extras.length || 0); slot++) {
        items.push([String(slot), RtPickLabel(slot), !RtSetUp(slot)]);
        keys.push(RtTestKey(slot, RtPickConfig(slot)));
    }
    if (multi) items.push(['all', 'All printers']);
    const sig = JSON.stringify([items, keys, queue]);
    if (sig === rtTestSig) return;
    rtTestSig = sig;
    let keep = '1';
    if (rtTestKeys.length && !row.hidden) {
        if (select.value === 'all') keep = multi ? 'all' : '1';
        else keep = String(keys.indexOf(rtTestKeys[Number(select.value) - 1]) + 1);
    }
    rtTestKeys = keys;
    rtTestQueue = queue;
    if (!items.some(i => i[0] === keep && !i[2])) {
        keep = '';
        items.unshift(['', 'Choose a printer', true]);
    }
    row.hidden = !multi && !!keep;
    RtSetOptions(select, items, keep);
}

// Does the test print follow the rules (3.0.0-beta.4)? Only with more than one printer: with one there is nothing to choose
function PrintersTestFollowsRules() {
    return !!working && working.extras.length > 0 && !rt$('test-rules-row').hidden && rt$('test-rules').checked;
}

// The person switched Follow the rules: the list Print on goes grey or comes back
function PrintersTestRulesChanged() { RtRenderTestTargets(); }

// The value of "printers" for the testPrint command: nothing with one printer, else the text all or the number of one printer
function PrintersTestTarget() {
    if (!rt$('test-printers-row').hidden && !rt$('test-printers').value) return null;
    if (!working || working.extras.length === 0 || rt$('test-printers-row').hidden) return undefined;
    const v = rt$('test-printers').value;
    return v === 'all' ? 'all' : String(parseInt(v, 10) || 1);
}

// Numbers for the Last print row: "printer 3", "printers 1 and 3", "printers 1, 2 and 3", and for many "printers 1, 2, 3, 4, 5 and 95 more"
function PrintersLastText(to) {
    if (!Array.isArray(to) || to.length === 0) return '';
    if (to.length === 1) return 'printer ' + to[0];
    if (to.length <= RT_LAST_SHOWN) return 'printers ' + to.slice(0, -1).join(', ') + ' and ' + to[to.length - 1];
    return 'printers ' + to.slice(0, RT_LAST_SHOWN).join(', ') + ' and ' + (to.length - RT_LAST_SHOWN) + ' more';
}

// Rows for the status card when there is more than one printer. Returns null with one. With up to five printers each has a row. With more there is one row that
// says how many cannot print, with a list (closed until opened) of just those.
function PrintersStatusRows(s) {
    const list = Array.isArray(s.printers) ? s.printers : [];
    if (list.length < 2) return null;
    if (list.length > RT_STATUS_ROWS) {
        const bad = [];
        for (const p of list) { const problem = RtStatusProblem(p); if (problem?.hard || problem?.unknown) bad.push([p, problem]); }
        const unknown = bad.filter(([, problem]) => problem.unknown).length;
        const counts = [];
        if (bad.length > unknown) counts.push((bad.length - unknown) + ' cannot print');
        if (unknown) counts.push(unknown + ' with unknown status');
        const kids = [h('span', null, `${list.length} printers, ${counts.join(', ') || 'all can print'}`)];
        if (bad.length > 0) {
            const lines = bad.map(([p, problem]) => {
                const why = !p.name ? (p.note || problem.text) : problem.text;
                return h('li', null, `Printer ${p.slot}${p.name ? ' (' + p.name + ')' : ''}: ${why}`);
            });
            const caption = unknown ? 'Show printers needing attention' : bad.length === 1 ? 'Show the printer that cannot print' : `Show the ${bad.length} printers that cannot print`;
            const details = h('details', { class: 'status-problems' }, h('summary', null, caption), h('ul', { class: 'status-problem-list' }, ...lines));
            details.open = rtStatusOpen;
            details.addEventListener('toggle', () => { rtStatusOpen = details.open; });
            kids.push(details);
        }
        return [['Printers', h('span', { class: 'status-printers' }, ...kids)]];
    }
    const rows = [];
    for (const p of list) {
        const png = p.mode === 'png';
        const problem = RtQueueProblem(p);
        const text = png ? 'preview only' : p.name ? p.name + (p.auto ? ' (auto-detected)' : '') : (p.note || (p.slot === 1 ? 'none found' : 'not set up'));
        const kids = [h('span', null, text)];
        if (problem) kids.push(h('span', { class: problem.unknown || p.queue?.state === 'stale' ? 'queue-stale' : 'queue-error' }, ' \xB7 ' + problem.text));
        rows.push([`Printer ${p.slot}`, h('span', null, ...kids)]);
    }
    return rows;
}

// The sentence of one printer that cannot print, or ''
function RtProblemSentence(p) {
    if (p.mode === 'png') return '';
    if (p.mode === 'vc500w' && p.sticker && p.sticker.connection === 'wifi' && !p.name) return `Printer ${p.slot} is a sticker printer with no address. Give its address below.`;      // 3.2.0
    if (!p.name) return p.slot === 1 ? 'No printer found for printer 1. Install your receipt printer, or pick one below.' : `Printer ${p.slot} is ${p.note ? 'not installed' : 'not set up'}. Pick a printer for it below.`;
    const problem = RtQueueProblem(p);
    if (problem) return `Printer ${p.slot}: ${problem.text}`;
    return '';
}

// A sentence for the status line when one of the printers cannot print, or '' when all can. With several it names the first and counts the others.
function PrintersProblem(s) {
    const list = Array.isArray(s.printers) ? s.printers : [];
    if (list.length < 2) return '';
    let first = '', count = 0, unknown = 0;
    for (const p of list) {
        const sentence = RtProblemSentence(p);
        if (!sentence) continue;
        if (RtQueueProblem(p)?.unknown) unknown++;
        else if (unknown === count) first = sentence;
        if (!first) first = sentence;
        count++;
    }
    if (unknown && count > 1) return `${first} ${count - 1} more ${count === 2 ? 'printer needs' : 'printers need'} attention.`;
    return count > 1 ? `${first} ${count - 1} more ${count === 2 ? 'printer cannot' : 'printers cannot'} print either.` : first;
}


// ---- the route check ---------------------------------------------------------------------------------------------------------------

const RT_CHECK_SETTINGS = ['printer', 'mode', 'vcConnection', 'vcAddress', 'paperSize', 'paperWidthMm', 'paperTray',
    'uncutHypeTrain', 'localCurrency', 'ticketKinds', 'ticketKindEdit', 'highRollerBits', 'youtubeHighRollerAmount'];

function RtClearCheck(note = '') {
    clearTimeout(rtCheckTimer);
    rtCheckPending = rtCheckContext = '';
    const result = rt$('check-result');
    result.hidden = !note;
    result.textContent = note;
}

// Keep the context after the answer, so a later status also invalidates a finished check.
function RtCheckState() {
    const s = pbStatus.settings, rates = pbStatus.exchange;
    return JSON.stringify([connectionTurn, pbStatus.settingsLoad, pbStatus.routingRevision || [s.extraPrinters, s.routing],
        RT_CHECK_SETTINGS.map(key => s[key]), RtPrinterName(1), RtKindNames(),
        rates && [rates.state, rates.date, rates.oldestDate, rates.newestDate, rates.revision, rates.local]]);
}

function RtCheckReady(refresh = false) {
    if (!working || !sbConnected || !statusSeen || !pbStatus || restoreSent || RtWaiting() ||
        RT_CHECK_SETTINGS.some(Protected) || tkEdits.size) return false;
    // RtCanon substitutes the last complete rule for an unfinished one. A check must
    // never silently route on that older version, even after the save is acknowledged.
    const limits = RtLimits();
    if (!working.routing.rules.every(rule => RtRuleSavable(rule, working.extras.length + 1, limits))) return false;
    if (RtCanon(working) === RtCanon(RtReadConfig(pbStatus.settings))) return true;
    // A focused rule control can delay a status repaint. On Check, apply that
    // status before reading the example. Never replace a draft or a pending edit.
    if (!refresh) return false;
    PrintersRender(pbStatus);
    return RtCheckReady();
}

for (const type of ['input', 'change']) document.addEventListener(type, ev => {
    if (RT_CHECK_SETTINGS.includes(ev.target.id)) RtClearCheck();
}, true);

function RtBuildCheck() {
    // A status can invalidate a pending check before the action returns its
    // stale reply. Keep the explanation even if the fields get rebuilt.
    const changed = rtCheckContext && (!RtCheckReady() || rtCheckContext !== RtCheckState());
    if (changed) RtClearCheck(rtCheckPending ? 'The settings or exchange rates changed. Review your rules and check again.' : '');
    let select = rt$('check-trigger');
    if (!select.options.length) {
        const groups = [];
        for (const platform of ['Twitch', 'YouTube', 'Kick', 'StreamElements', 'Streamlabs', 'Fourthwall']) {
            groups.push({ label: platform, items: ROUTE_CATALOG.triggers.filter(t => t.platform === platform).map(t => [t.id, `${t.platform}: ${t.label}`]) });
        }
        const fresh = RtSelect(groups, 'TwitchCheer', { id: 'check-trigger' });
        select.replaceWith(fresh);
        fresh.addEventListener('change', () => { RtClearCheck(); RtBuildCheck(); });
        select = fresh;
    }
    const trigger = select.value;
    const seen = new Map();
    const mixed = new Set();
    for (const rule of working.routing.rules) {
        if (!RtTriggerMatches(rule.trigger, trigger)) continue;
        for (const c of rule.when) {
            if (!RT_FIELD_NAME.test(c.field)) continue;
            const kind = RtKindOf(rule, c);
            // One event has one value. A text box also accepts numeric and flag examples.
            if (seen.has(c.field) && seen.get(c.field) !== kind) mixed.add(c.field);
            seen.set(c.field, mixed.has(c.field) ? 'text' : kind);
        }
    }
    // A free print never matches payment conditions, even without a dedicated kind rule.
    const kinds = RtKindNames();
    if (!kinds.includes(rtCheckValues[RT_KIND_FIELD])) delete rtCheckValues[RT_KIND_FIELD];
    if (trigger === RT_KIND_TRIGGER && kinds.length) seen.set(RT_KIND_FIELD, 'text');
    // 3.0.9: a rule tests the amount of a Super Chat or Super Sticker in the streamer's currency, so the check asks for the currency it was paid in too (empty: the YouTube currency)
    if (RT_YOUTUBE_MONEY.includes(trigger) && seen.has('microAmount') && !seen.has('currencyCode')) seen.set('currencyCode', 'text');
    const fields = Array.from(seen, ([name, kind]) => [name, kind, RtFieldInfo(trigger, name)]);
    const sig = JSON.stringify([trigger, fields, [...mixed]]);
    if (sig === rtCheckSig) return;                      // the boxes are what they were: the person's typing in them stays
    if (rtCheckContext) RtClearCheck();              // retain error notes until a user edit or the next Check
    rtCheckSig = sig;
    const box = rt$('check-fields');
    const kids = [];
    if (seen.size === 0) kids.push(h('p', { class: 'hint' }, 'No rule tests a parameter of this trigger, so the answer does not depend on any value.'));
    for (const [name, kind, info] of fields) {
        let control;
        if (info && info.choices && (!mixed.has(name) || name === RT_KIND_FIELD)) control = RtSelect([['', '(not given)']].concat(info.choices.map(c => [c[0], c[1]])), rtCheckValues[name] || '', { 'aria-label': name });
        else if (kind === 'flag') control = RtSelect([['', '(not given)'], ['true', 'yes'], ['false', 'no']], rtCheckValues[name] || '', { 'aria-label': name });
        else control = h('input', { type: kind === 'number' ? 'number' : 'text', step: 'any', 'aria-label': name, placeholder: kind === 'number' ? 'Number' : name === 'currencyCode' && RT_YOUTUBE_MONEY.includes(trigger) ? 'Your YouTube currency' : 'Text' });
        if (control.tagName === 'INPUT') control.value = rtCheckValues[name] !== undefined ? rtCheckValues[name] : '';
        else rtCheckValues[name] = control.value;     // forget a removed kind instead of silently reselecting it later
        const edited = () => { rtCheckValues[name] = control.value; RtClearCheck(); };
        control.addEventListener('input', edited);
        control.addEventListener('change', edited);
        control.setAttribute('data-field', name);
        control.setAttribute('data-factor', String(info && info.factor ? info.factor : 1));
        kids.push(RtRow(info ? info.label : name, name, control));
    }
    box.replaceChildren(...kids);
}

function RtTriggerMatches(pattern, key) {
    if (pattern === '*') return true;
    if (pattern.length > 1 && pattern.endsWith('*')) return key.toLowerCase().startsWith(pattern.slice(0, -1).toLowerCase());
    return pattern.toLowerCase() === key.toLowerCase();
}

async function RtCheck() {
    RtClearCheck();
    if (!RtCheckReady(true)) {
        RtClearCheck('Finish any incomplete rules and wait for Printer Bot to confirm your settings, then check again.');
        return;
    }
    const trigger = rt$('check-trigger').value;
    const values = Object.create(null);
    document.querySelectorAll('#check-fields [data-field]').forEach(c => {
        const v = c.value.trim();
        if (v === '') return;
        const factor = Number(c.getAttribute('data-factor')) || 1;
        values[c.getAttribute('data-field')] = factor !== 1 && isFinite(Number(v)) ? String(Math.round(Number(v) * factor)) : v;
    });
    if (RT_YOUTUBE_MONEY.includes(trigger) && values.microAmount !== undefined && values.currencyCode === undefined) {      // an amount with no currency given is in the YouTube currency
        // A focused menu can still show the currency from before another dock's save.
        const own = pbStatus.settings.localCurrency;
        if (typeof own === 'string' && CURRENCY_CODE.test(own)) values.currencyCode = own;
    }
    const json = JSON.stringify(values);
    if (json.length > 8192) { RtClearCheck('Shorten the values and check again.'); return; }
    const id = TkRandomId();
    const request = { trigger, values: json, id };
    if (pbStatus.routingRevision) request.routingRevision = pbStatus.routingRevision;
    RtClearCheck('Asking Printer Bot...');
    rtCheckPending = id;
    rtCheckContext = RtCheckState();
    rtCheckTimer = setTimeout(() => {
        if (id !== rtCheckPending) return;
        RtClearCheck('Printer Bot did not answer. Check again.');
        if (sbConnected) Send('status');
    }, 15000);
    let sent = false;
    try { sent = await Send('routeCheck', request); } catch { /* disconnected */ }
    if (!sent && id === rtCheckPending) RtClearCheck('Could not send the check. Check your connection and try again.');
}

// Names of printers for a sentence: up to ten, joined with commas and "and", and "and N more" after that
function RtNameList(names, shown) {
    if (names.length <= 1) return names.join('');
    if (names.length <= shown) return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    return names.slice(0, shown).join(', ') + ' and ' + (names.length - shown) + ' more';
}

// 3.2.0-beta.3: what the printers a rule chose print the event on, when a rule names a paper or a tray: ' Printer 2 prints it on a 4 x 6 in card from MPTray (rule 3).'
// 3.2.0-beta.7: a printer with more than one receipt (every rule prints, Do not stop at first match) has a sentence for each, its own paper and tray too
function RtChoicesText(data) {
    const all = Array.isArray(data.choices) ? data.choices.filter(isObj) : [];
    const count = new Map();
    for (const c of all) { const p = Math.round(num(c.printer)); count.set(p, (count.get(p) || 0) + 1); }
    const choices = all.filter(c => c.paperSize || c.paperTray || count.get(Math.round(num(c.printer))) > 1);
    return choices.slice(0, RT_NAMES_SHOWN).map(c => ` ${RtPrinterLabel(Math.round(num(c.printer)))} prints it ${RtChoicePhrase(c) || 'on its own paper and tray'} (rule ${Math.round(num(c.rule))}).`).join('');
}

// 3.2.0-beta.7 (the owner, 18 October 2026): with Do not stop at first match on, every rule an event passes prints, on its printer with its paper and tray (the core's choices
// hold one entry for each receipt a rule sends, RtChoicesText), and a rule whose receipt would be the same as an earlier receipt of its printer adds no print. The core names those
// rules (same: { rule, as: the earlier rule, printer }), and the answer says which, by printer and earlier rule in the order the core gives them. An action that does not name
// them gets no such sentence. Until 3.2.0-beta.7 a printer printed an event once, and the page worked out which rules added no print from the rules of the status.
function RtSameText(data) {
    const groups = new Map();                                               // '<printer>:<earlier rule>' -> { printer, as, rules }
    for (const x of Array.isArray(data.same) ? data.same.filter(isObj) : []) {
        const rule = Math.round(num(x.rule)), as = Math.round(num(x.as)), printer = Math.round(num(x.printer));
        if (!(rule >= 1 && as >= 1 && printer >= 1)) continue;
        const key = `${printer}:${as}`;
        if (!groups.has(key)) groups.set(key, { printer, as, rules: [] });
        groups.get(key).rules.push(rule);
    }
    if (groups.size === 0) return '';
    const parts = [...groups.values()].map(g => `${g.rules.length === 1 ? 'rule ' + g.rules[0] + ' adds' : 'rules ' + RtNameList(g.rules.map(String), RT_NAMES_SHOWN) + ' add'} no print, because rule ${g.as} already prints the same receipt on printer ${g.printer}`);
    const more = parts.length > RT_NAMES_SHOWN ? `; and the same on ${parts.length - RT_NAMES_SHOWN} more printers` : '';
    const text = parts.slice(0, RT_NAMES_SHOWN).join('; ') + more;
    return ` ${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

// The answer to a route check
function PrintersOnRoute(data) {
    const result = rt$('check-result');
    if (!rtCheckPending || rtCheckPending !== data.id || data.trigger !== rt$('check-trigger').value) return;
    clearTimeout(rtCheckTimer);
    rtCheckPending = '';
    if (data.stale || !RtCheckReady() || rtCheckContext !== RtCheckState()) {
        RtClearCheck('The settings changed. Review your rules and check again.');
        if (data.stale) Send('status');
        return;
    }
    const all = Array.isArray(data.printers) ? data.printers.map(n => Math.round(num(n))).filter(n => n >= 1) : [];
    const hype = Array.isArray(data.hypeTrain) ? data.hypeTrain.map(n => Math.round(num(n))).filter(n => n >= 1 && all.includes(n)) : [];
    const slots = all.filter(n => !hype.includes(n));
    const names = slots.map(RtPrinterLabel);
    const also = hype.length ? ` ${RtNameList(hype.map(RtPrinterLabel), RT_NAMES_SHOWN)} ${hype.length === 1 ? 'also takes it, because it has' : 'also take it, because they have'} Do not cut Hype Trains.` : '';
    const rules = Array.isArray(data.rules) ? data.rules.map(n => Math.round(num(n))) : [];
    const what = RtTriggerPhrase(str(data.trigger, 48));
    if (slots.includes(1) && !RtSetUp(1)) result.textContent = `This ${what} waits on printer 1 until you choose a Wi-Fi address.${also}`;
    else if (data.single === true) result.textContent = 'There is one printer, so every event prints on it.';
    else if (data.fallback === true) {
        const held = pbStatus && isObj(pbStatus.settings) && isObj(pbStatus.settings.routing) ? Math.round(num(pbStatus.settings.routing.routeAllElse)) : 0;
        result.textContent = held >= 1 && !slots.includes(held)
            ? `This ${what} passes no rule. Printer ${held} is the printer for everything else and is not set up, so this event prints on ${RtNameList(names, RT_NAMES_SHOWN)}.${also}`
            : `This ${what} passes no rule, so it prints on ${RtNameList(names, RT_NAMES_SHOWN)}, the printer for everything else.${also}`;
    }
    else result.textContent = `This ${what} prints on ${RtNameList(names, RT_NAMES_SHOWN)}.${RtChoicesText(data)} It passes ${rules.length === 1 ? 'rule ' + rules[0] : 'rules ' + (rules.length <= RT_NAMES_SHOWN ? rules.join(', ') : rules.slice(0, RT_NAMES_SHOWN).join(', ') + ' and ' + (rules.length - RT_NAMES_SHOWN) + ' more')}.${RtSameText(data)}${also}`;
    if (data.plainOnly === true) result.textContent += ' This is a plain-text estimate. A styled High Roller message may match different rules.';
}

rt$('add-printer-button').addEventListener('click', RtAddPrinter);
rt$('add-printer-button-multi').addEventListener('click', RtAddPrinter);
rt$('check-button').addEventListener('click', RtCheck);
rt$('cards-expand').addEventListener('click', () => RtSetAllOpen(true));
rt$('cards-collapse').addEventListener('click', () => RtSetAllOpen(false));
rt$('cards-find').addEventListener('input', RtApplyFilter);
rt$('rules-title').addEventListener('click', () => RtSetRulesOpen(!rtRulesOpen));
RtFocus(rt$('add-rule'), 'ar');                                             // 3.2.0-beta.5: the rules section
rt$('add-rule').addEventListener('click', () => RtAddRule());
rt$('allMatches').addEventListener('change', () => RtEdit(w => { w.routing.stopAtFirstMatch = !rt$('allMatches').checked; }, true, true));
// 3.2.0-beta.4: a drag of a rule by its handle follows the pointer anywhere on the page (RtHookMove)
document.addEventListener('pointermove', (ev) => { if (rtDrag && ev.pointerId === rtDrag.pointer) { rtDrag.y = ev.clientY; RtDragMove(); } });
document.addEventListener('pointerup', (ev) => { if (rtDrag && ev.pointerId === rtDrag.pointer) RtDragEnd(true); });
document.addEventListener('pointercancel', (ev) => { if (rtDrag && ev.pointerId === rtDrag.pointer) RtDragEnd(false); });
{
    const elseList = rt$('route-else');
    RtFocus(elseList, 'else');
    elseList.addEventListener('change', () => RtEdit(w => { w.routing.routeAllElse = parseInt(elseList.value, 10); }, true));
}
for (const id of ['printProfile', 'dither', 'allowHighRoller', 'uncutHypeTrain', 'vcTapeMm']) rt$(id).addEventListener('change', () => { if (working) RtRefreshWords(); });
for (const id of ['paperWidthMm', 'paperTray']) rt$(id).addEventListener('change', PrintersUpdateMore);         // 3.2.0-beta.4: what printer 1's rules show of it
rt$('highRollerBits').addEventListener('input', RtRenderHighRoller);
rt$('highRollerBits').addEventListener('change', RtRenderHighRoller);
rt$('youtubeHighRollerAmount').addEventListener('input', RtRenderYouTube);
