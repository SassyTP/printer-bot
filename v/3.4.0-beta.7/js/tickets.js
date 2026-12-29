// ============================================================================
// Printer Bot dock: free-print tickets (3.4.0-beta.4, the owner's giveaway feature, design U5 section 6)
//
// Issuers in the owner's list give viewers free prints from chat (!giveprint @name kind count), and a viewer uses one with the word of its kind (!sticker hello).
// This file draws the card "Free-print tickets": the settings (tickets on or off, the kinds with their word and printer, the issuers, the bounds, Answer issuers
// in chat), Give tickets, the open tickets with their pages and Remove, the history with Give back, the banner of a damaged tickets file with its two choices,
// and the line for a Printer Bot that has no tickets.
//
// Rules this file follows (the same as app.js):
//   - The card shows only when the status carries a `tickets` object (every core from 3.4.0-beta.4 sends one). Without it the card holds one line and no
//     button (FU5.1.18), so the dock never offers what the core cannot do.
//   - Names and texts come from the core and, through it, from Twitch and chat. Each one is cleaned (TkText: no control, bidirectional, zero-width or other
//     invisible mark, a length cap) and goes into the page as text (the h() helper of app.js), never as markup.
//   - Every command goes through Send of app.js, which adds the session key, and none is sent before the dock holds a key.
//   - Every command carries a request id the dock makes (req). An answer is used only when it echoes an id this dock sent: every WebSocket client sees every
//     answer (design D18), and another dock's answer is not ours.
//   - The open tickets and the history go out only when the dock asks (D18): when the card or the history is opened, and on Refresh.
//   - The settings go through pendingSettings and SaveSettings of app.js, as every other setting; the two lists travel inside settingsJson.
//
// This file is loaded before app.js and uses its helpers ($, h, str, num, isObj, hasOwn, store, Send, pendingSettings, inFlight, pbStatus, sessionKey,
// connectionTurn, SaveSettings) only when it runs, after both files have loaded.
// ============================================================================

const TK_OLD_LINE = 'Free-print tickets need Printer Bot 3.4.0-beta.4 or newer and its import.';
const TK_DEFAULT_GIVE = '!giveprint';
const TK_SETUP = 'No ticket command has run in chat since Printer Bot started. If a command does nothing after an import, restart Streamer.bot.';
const TK_MAX_KINDS = 16, TK_MAX_ISSUERS = 100;                           // design 3.1 (A3)
const TK_BOUNDS = {                                                       // design 3.1: [lowest, highest, default]
    ticketMaxPerGrant: [1, 1000, 10],
    ticketMaxOpen: [1, 16000, 5000],
    ticketMaxPerViewer: [1, 1000, 100],
};
const TK_LIST_PAGES = 100, TK_HISTORY_PAGES = 1000;                       // the highest page number each command takes (T4c's list)
const TK_ARM_MS = 5000;                                                   // Remove all waits this long for its second click, as Discard all
const TK_CONFIRM_MIN_MS = 800;                                            // a second click sooner than this is the rest of a double-click (as RT_CONFIRM_MIN_MS)
const TK_CHANGED_MS = 4000;                                               // how long the button says that the tickets changed between the two clicks
const TK_ANSWER_MS = 10000;                                               // a command that gets no answer in this time frees its button and says so (a lookup waits up to 5 s for Twitch)
const TK_MAX_ITEMS = 200;                                                 // items of one page (T4c's list)
const TK_STUCK_TEXT = 'Twitch lookups are stuck, restart Streamer.bot.';
const TK_NO_ANSWER = 'Printer Bot did not answer. Try again.';

const tk = {
    init: false,
    status: null,            // { on, stopped, interrupted, lookupStuck } from the last status, or null (a Printer Bot without tickets)
    lookupSample: '',        // order the lookup and setup warnings independently of the other fields
    state: null,             // the state block of the last ticketList or ticketHistory answer
    list: null,              // { page, pages, total, items } of the last ticketList answer
    history: null,           // { page, pages, total, shorter, items } of the last ticketHistory answer
    listPage: 0, historyPage: 0,
    turn: -1,                // the connection the asks below belong to (connectionTurn of app.js)
    // A page is requested only while its read is pending or its rows are current.
    get listAsked() { return !!this.list || this.busy.has('list-refresh'); },
    get historyAsked() { return !!this.history || this.busy.has('history-refresh'); },
    readErrors: { list: '', history: '' },
    listWarning: '',         // expand once per warning, even if status broadcasts repeat it
    listAutoOpen: '',        // 'waiting' or 'warning' never changes the saved preference
    listFocus: '',           // replacement control wanted only while the list itself has focus
    reqs: new Map(),         // req -> { cmd, at, extra } of every command this dock sent and that has no answer yet
    gifts: new Map(),        // normalized inputs -> unanswered gift, retained on timeout and reconnect
    loginEdit: 0,            // retyping the same recipient can start another gift
    lines: { give: '', issuer: '', list: '', history: '', banner: '', kinds: '' },       // the answer or error under each part
    lineWarn: {},
    armedAt: 0, changedAt: 0, token: null,                                                 // Remove all: its first click, a 'changed' answer, the token the core armed
    retryTimer: null,        // a fresh Remove all must wait for the core's previous challenge to expire
    lateArms: new Map(),     // abandoned Remove all request ID -> generation and reconnect deadline, never a token
    found: null,             // the account a lookup found: { id, login, display }, waiting for Add as issuer
    resolve: null,           // the last answer of ticketResolve: { choice, left, more }
    busy: new Set(),         // the buttons that wait for an answer (by their key)
    sigs: {},
};

// ---- text and values -------------------------------------------------------------------------------------------------------------

// Control characters, bidirectional marks, zero-width and joiner marks, variation selectors, the byte order mark, other invisible marks and the tag characters
// (U+E0000 to U+E007F) are taken out of every text from the core before it is shown (design 6, FU5.1.16). The result is cut at `max` characters, never inside
// a surrogate pair.
const TK_INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb]|\udb40[\udc00-\udc7f]/g;
function TkText(v, max) {
    const s = str(v, max * 4).replace(TK_INVISIBLE, '');
    const chars = Array.from(s);
    return chars.length > max ? chars.slice(0, max).join('') : s;
}
const TkHex32 = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v) ? v : '';
const TkId = (v) => typeof v === 'string' && /^[0-9]{1,20}$/.test(v) ? v : '';
const TkBy = (v) => v === 'dock' || v === 'giveback' ? v : TkId(v);
const TkInt = (v, lo, hi) => { const n = Math.round(num(v)); return n < lo ? lo : n > hi ? hi : n; };
const TkLogin = (v) => typeof v === 'string' && /^[a-z0-9_]{1,25}$/.test(v) ? v : '';
// What the person typed as a Twitch name: one leading @ off, lowercase, 1 to 25 of a-z 0-9 _ (the core's own rule, design 4.1 step 3), or '' when it is not one
function TkTypedLogin(v) {
    let s = str(v, 100).trim();
    if (s.startsWith('@')) s = s.slice(1);
    s = s.toLowerCase();
    return /^[a-z0-9_]{1,25}$/.test(s) ? s : '';
}
const TkKindName = (v) => typeof v === 'string' && /^[a-z0-9_-]{1,20}$/.test(v) ? v : '';
const TkWord = (v) => typeof v === 'string' && /^![a-z0-9_]{1,24}$/i.test(v) ? v.toLowerCase() : '';

// A request id of this dock: 32 hex digits from the browser's random source
function TkRandomId() {
    let id = '';
    try {
        const b = new Uint8Array(16);
        crypto.getRandomValues(b);
        id = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    } catch (e) {
        for (let i = 0; i < 32; i++) id += Math.floor(Math.random() * 16).toString(16);
    }
    return id;
}
function TkReq(cmd, extra) {
    const id = extra && extra.gift ? extra.gift.id : TkRandomId();
    tk.reqs.set(id, { cmd, at: Date.now(), status: tk.status, extra: extra || null });
    return id;
}

// Sends a ticket command with its request id. Nothing goes out before the dock holds the session key (the core refuses a ticket command without it).
function TkSend(cmd, args, busyKey, extra) {
    if (!sessionKey) { TkFailed(cmd, 'Not connected to Printer Bot yet.'); TkRender(); return false; }
    // Eviction would orphan the first command's reply, timeout and busy button.
    if (tk.reqs.size >= 50) {
        TkFailed(cmd, 'Too many ticket requests are waiting. Wait for replies and try again.');
        TkRender();
        return false;
    }
    const req = TkReq(cmd, Object.assign({ busy: busyKey || '' }, extra || {}));
    const attempt = tk.reqs.get(req);
    const fail = message => {
        if (tk.reqs.get(req) !== attempt) return;   // an earlier send or timer must not cancel a retry
        if (cmd === 'ticketRemove' && attempt.extra.all) TkRememberArm(req, attempt);
        // Keep reports uncertain credit. If the actual removal lost its
        // answer, neither view may offer that credit again until reloaded.
        if (cmd === 'ticketRemove' && !attempt.extra.arm && tk.resolve?.more.length) TkStartRead('ticketList', 'list');
        tk.reqs.delete(req);
        tk.busy.delete(busyKey);
        TkFailed(cmd, message);
        TkRender();
    };
    if (busyKey) {
        tk.busy.add(busyKey);
        setTimeout(() => fail(TK_NO_ANSWER), TK_ANSWER_MS);
    }
    // Avoid flashing the list open for an ordinary first load. A slow read
    // exposes its progress without saving that as the operator's choice.
    if (cmd === 'ticketList') setTimeout(() => {
        if (tk.reqs.get(req) !== attempt || !TkCardOpen() || !tk.status || tk.status.stopped) return;
        const fold = $('d7-open');
        if (!fold.open) {
            tk.listAutoOpen = 'waiting';
            fold.open = true;
        }
    }, 1000);
    const sent = Send(cmd, Object.assign({}, args, { req }));
    if (cmd === 'ticketList' || cmd === 'ticketHistory') {
        Promise.resolve(sent).then(ok => { if (ok === false) fail('The request could not be sent. Try again.'); });
    }
    TkRender();
    return true;
}

// The part of the card under which a command's answer shows
function TkPartOf(cmd) {
    return cmd === 'ticketGrant' ? 'give' : cmd === 'ticketIssuerLookup' ? 'issuer' : cmd === 'ticketGiveBack' || cmd === 'ticketHistory' ? 'history'
        : cmd === 'ticketResolve' ? 'banner' : 'list';
}
function TkLine(part, text, warn) { tk.lines[part] = text; tk.lineWarn[part] = !!warn; }

// The core can repeat the lookup banner as the result of Give or Look up.
// Keep every other result, including a different failure or an unfinished request.
function TkLookupRecovered() {
    for (const part of ['give', 'issuer']) {
        if (tk.lines[part] === TK_STUCK_TEXT) TkLine(part, '', false);
    }
    for (const pending of tk.reqs.values()) pending.lookupRecovered = true;
}

function TkLookupLine(part, text, warn, request) {
    if (request.lookupRecovered && text === TK_STUCK_TEXT) TkLine(part, '', false);
    else TkLine(part, text, warn);
}

// Fixed-width hex preserves the core's order without rounding a 64-bit tick.
// Older cores have no sample, so keep their request and connection checks.
function TkAcceptLookup(data, legacyAllowed) {
    if (typeof data?.lookupStuck !== 'boolean') return false;
    if (typeof data.lookupSample === 'string' && /^[0-9a-f]{16}$/.test(data.lookupSample)) {
        if (data.lookupSample <= tk.lookupSample) return false;
        tk.lookupSample = data.lookupSample;
    } else if (!legacyAllowed) return false;
    if (!data.lookupStuck) TkLookupRecovered();
    return true;
}

// Both pages come from the same file. After a failed read, discard its rows
// and pending confirmations. An ordinary status cannot validate the balances.
function TkClearViews() {
    tk.list = tk.history = tk.state = null;
    tk.token = null; tk.armedAt = 0;
    tk.readErrors.list = tk.readErrors.history = '';
    for (const [id, pending] of tk.reqs) {
        if (pending.cmd !== 'ticketList' && pending.cmd !== 'ticketHistory') continue;
        tk.reqs.delete(id);
        tk.busy.delete(pending.extra.busy);
    }
}
function TkFailed(cmd, message, state) {
    if (cmd === 'ticketRemove') { tk.token = null; tk.armedAt = 0; }
    if (cmd !== 'ticketList' && cmd !== 'ticketHistory') { TkLine(TkPartOf(cmd), message, true); return; }
    // The failing request has already released its button. Preserve errors on
    // both affected pages without making an idle page look like a pending read.
    const list = cmd === 'ticketList' || tk.listAsked || tk.readErrors.list;
    const history = cmd === 'ticketHistory' || tk.historyAsked || tk.readErrors.history;
    TkClearViews();
    if (state && state.stopped) tk.state = state;
    if (list) tk.readErrors.list = 'Ticket balances unavailable. ' + message;
    if (history) tk.readErrors.history = 'Ticket history unavailable. ' + message;
}

// Keep one value per field across queued and outstanding saves. A replacement
// keeps its earlier remove only if that remove was unsent when the add was queued.
let tkByName = false, tkEditNumber = 0;
const tkEdits = new Map();                    // kind:key -> { number, kind, field, value, id, sent }
const tkSentIds = new Set();                  // even a superseded save can report a refusal
const TK_EDIT_LIMIT = 64;
const TkOrdered = () => Array.from(tkEdits.values()).sort((a, b) => a.number - b.number);

function TkRuleKind(r) {
    if (!isObj(r) || r.trigger !== 'TwitchRewardRedemption' || !Array.isArray(r.when) || r.when.length !== 1) return '';
    const c = r.when[0];
    return isObj(c) && c.field === 'pbTicketKind' && c.op === 'is' ? TkKindName(c.value) : '';
}

// The Rules picker asks for names for each rule. It need not walk the rules again.
function TkKindView(list, edits) {
    const kinds = Array.isArray(list) ? list.slice(0, TK_MAX_KINDS).filter(isObj).map(k => ({ ...k })) : [];
    for (const { kind, field, value } of edits) {
        const k = kinds.find(x => x.name === kind);
        if (field === 'exists') {
            if (value.add) {
                if (!k) kinds.push({ name: kind, word: value.word, slot: 0, highRoller: false });
                continue;
            }
            if (k) kinds.splice(kinds.indexOf(k), 1);
        } else if (k && field !== 'paper') k[field] = value;
    }
    return kinds;
}

// Build a view without changing the status, the patch awaiting confirmation or a backup source.
// Only an exact, single-condition kind rule belongs to a card. Keep its position across moves.
function TkView(settings, edits = TkOrdered()) {
    if (!tkByName || !edits.length) return settings;
    const kinds = TkKindView(settings.ticketKinds, edits);
    const routing = isObj(settings.routing) ? settings.routing : { routeAllElse: 1 };
    const rules = Array.isArray(routing.rules) ? routing.rules.slice(0, 300) : [];
    for (const { kind, field, value } of edits) {
        if (field !== 'slot' && field !== 'paper' && !(field === 'exists' && value.remove)) continue;
        if (field === 'exists' || value === 0) {
            for (let i = rules.length - 1; i >= 0; i--) {
                if (TkRuleKind(rules[i]) === kind) rules.splice(i, 1);
            }
            continue;
        }
        const index = rules.findIndex(r => TkRuleKind(r) === kind);
        const k = kinds.find(x => x.name === kind);
        const to = field === 'slot' ? value : index >= 0 ? rules[index].to : k && k.slot;
        if (!Number.isInteger(to) || to < 1 || to > 100) continue;
        const rule = index >= 0 ? { ...rules[index] } : {
            to, trigger: 'TwitchRewardRedemption', when: [{ field: 'pbTicketKind', op: 'is', value: kind }]
        };
        if (rule.to !== to) {
            rule.to = to;
            delete rule.paperSize;
            delete rule.paperTray;
        }
        if (field === 'paper') {
            if (value) rule.paperSize = value;
            else delete rule.paperSize;
        }
        if (index >= 0) rules[index] = rule;
        else rules.push(rule);
    }
    return { ...settings, ticketKinds: kinds, routing: { ...routing, rules } };
}

// Both print checks take a shallow copy of pendingSettings before SaveSettings runs.
// Give the batch its id here and fill the shared array in place at send time.
function TkBatch() {
    const waiting = TkOrdered().filter(e => !e.id);
    if (waiting.length <= TK_EDIT_LIMIT) return waiting;
    // Keep the slot and paper of a single click together at the batch boundary.
    let end = TK_EDIT_LIMIT;
    if (waiting[end].number === waiting[end - 1].number) end--;
    // Defer a remove if its matching add would go in a later save.
    return waiting.slice(0, end).filter(e => {
        if (e.field !== 'exists' || !e.value.remove) return true;
        const add = tkEdits.get(e.kind + ':add');
        return !add || add.number <= waiting[end - 1].number;
    });
}

function TkStageEdits() {
    const waiting = TkBatch();
    if (!waiting.length) {
        delete pendingSettings.ticketKindEdit;
        delete pendingSettings.ticketKindEditId;
        return;
    }
    const batch = [], adds = new Map();
    let last = 0;
    for (const { kind, field, value, number } of waiting) {
        // A new kind needs its word in the add itself, including after a failed send.
        if (field === 'word' && adds.has(kind)) {
            adds.get(kind).word = value;
            continue;
        }
        if (number !== last) batch.push({ kind });
        last = number;
        const item = batch[batch.length - 1];
        if (field === 'exists') {
            Object.assign(item, value);
            if (value.add) adds.set(kind, item);
        } else item[field] = value;
    }
    pendingSettings.ticketKindEdit = batch;
    pendingSettings.ticketKindEditId = TkRandomId();
}

function TkQueue(kind, change) {
    if (!tkByName || !TkKindName(kind)) return;
    const number = ++tkEditNumber;
    if (change.exists) {
        if (change.exists.remove) tkEdits.delete(kind + ':add');
        else {
            const remove = tkEdits.get(kind + ':remove');
            if (remove && remove.sent) tkEdits.delete(kind + ':remove');
        }
        for (const field of ['slot', 'paper', 'word', 'highRoller']) tkEdits.delete(kind + ':' + field);
    } else if (hasOwn(change, 'slot')) tkEdits.delete(kind + ':paper');
    for (const [field, value] of Object.entries(change)) {
        const key = field === 'exists' ? (value.add ? 'add' : 'remove') : field;
        tkEdits.set(kind + ':' + key, { number, kind, field, value, id: '', sent: false });
    }
    TkStageEdits();
}

function TkSendEdits(patch) {
    const id = patch.ticketKindEditId;
    if (!id) return;
    tkSentIds.add(id);
    for (const e of TkBatch()) {
        e.id = id;
        e.sent = true;
    }
    const setting = key => hasOwn(patch, key) ? patch[key] : TkBaseSetting(key);
    const extras = setting('extraPrinters');
    for (const edit of patch.ticketKindEdit) {
        if (!edit.slot) continue;
        const p = edit.slot === 1 ? { printer: setting('printer'), vcAddress: setting('vcAddress') }
            : Array.isArray(extras) ? extras[edit.slot - 2] : null;
        edit.printer = isObj(p) && typeof p.printer === 'string' ? p.printer.slice(0, 256).trim() : '';
        edit.address = isObj(p) && typeof p.vcAddress === 'string' ? p.vcAddress.slice(0, 253).trim() : '';
    }
    TkStageEdits();
    if (pendingSettings.ticketKindEdit) saveTimer = setTimeout(SaveSettings, 400);
}

function TkFailedEdits(id) {
    if (!tkSentIds.delete(id)) return false;
    // Check before clearing ids so edits in this same save can retry together.
    for (const e of tkEdits.values()) {
        if (e.id === id) continue;
        const remove = tkEdits.get(e.kind + ':remove');
        if (remove && remove.id === id && remove.number < e.number) tkEdits.delete(e.kind + ':remove');
    }
    let restored = false;
    for (const e of tkEdits.values()) {
        if (e.id !== id) continue;
        e.id = '';
        restored = true;
    }
    if (restored) TkStageEdits();
    return restored;
}

function TkForgetEdits(sent) {
    for (const [key, e] of tkEdits) if (!!e.id === sent) tkEdits.delete(key);
    if (sent) tkSentIds.clear();
    else TkStageEdits();
}

// Also check a late failure that puts a save back after capabilities changed.
function TkCheckWaiting() {
    if (!tkByName) {
        if (pendingSettings.ticketKindEdit) { TkForgetEdits(false); ShowSaveFailure(); }
        return;
    }
    // A restore is an explicit replacement. A list edited for an older core is not.
    if (hasOwn(pendingSettings, 'ticketKinds') && (!restoreSent || pendingSettings.ticketKinds !== restoreSent.settings.ticketKinds)) {
        delete pendingSettings.ticketKinds;
        ShowSaveFailure();
    }
    delete tkLate.ticketKinds;
}

// Run before the Rules list is drawn and before the first status flushes offline changes.
function TkEditStatus(t, reverted = {}) {
    tkByName = isObj(t) && t.byName === true;
    TkCheckWaiting();
    if (!tkByName) return;
    const refused = [];
    for (const entry of Array.isArray(t.editsSeen) ? t.editsSeen.slice(-16) : []) {
        if (!isObj(entry) || !tkSentIds.delete(entry.id)) continue;
        for (const [key, e] of tkEdits) if (e.id === entry.id) {
            tkEdits.delete(key);
            if (Array.isArray(entry.refused) && entry.refused.length) {
                reverted.ticketKinds = true;
                if (['slot', 'paper', 'exists'].includes(e.field)) reverted.routing = true;
            }
        }
        if (!Array.isArray(entry.refused)) continue;
        for (const line of entry.refused.slice(0, TK_EDIT_LIMIT)) {
            if (typeof line === 'string') refused.push(TkText(line, 300));
        }
    }
    if (refused.length) {
        ShowSaveFailure(refused);
        if (reverted.ticketKinds) TkLine('kinds', 'Printer Bot refused a change. Check the kinds shown here.', true);
    }
}

// printers.js reads the status both on render and inside RtFromNewest. Give both reads
// the same view, while leaving the original status available for save confirmation.
function TkSyncRules() {
    if (!tkByName || !tkEdits.size || typeof working === 'undefined' || !working) return;
    const view = TkView({ ticketKinds: TkBaseSetting('ticketKinds'), routing: working.routing });
    working.routing = view.routing;
    RtMarkGood(working);
}

if (typeof RtReadConfig === 'function' && typeof RtEdit === 'function') {
    const readConfig = RtReadConfig, edit = RtEdit;
    RtReadConfig = function(settings) {
        return readConfig(tkByName && pbStatus && settings === pbStatus.settings ? TkView(settings) : settings);
    };

    // Keep the printer editor's checks, focus handling and unfinished rules. Its normal
    // save replaces both lists. For a kind's printer or paper keep only the clicked field
    // and leave any earlier, unrelated printer patch intact.
    RtEdit = function(change, rebuild, globalRouting = false, typing = null) {
        if (!tkByName || !working) return edit(change, rebuild, globalRouting, typing);
        TkSyncRules();
        if (globalRouting) return edit(change, rebuild, true); // no ticket kind or rule is being edited
        const previous = { ...pendingSettings };
        const shown = working;
        let byName = false, moved = false, dropped = false, unchanged = false;
        edit(w => {
            const before = w.routing.rules.map(rule => ({ rule, kind: TkRuleKind(rule), to: rule.to, paper: rule.paperSize || '' }));
            // RtFromNewest checks printer numbers and triggers. Two different kinds
            // can have both in common, so also check the names the controls belonged to.
            if (w !== shown && before.some((old, i) => old.kind !== TkRuleKind(shown.routing.rules[i]))) { moved = true; return; }
            // A newer status can already have the paper that was just picked.
            // In that case there is no change to send and no reason to save both lists.
            const refreshed = w !== shown && before.some(old => old.kind) ? RtCanon(w) : '';
            const count = w.extras.length;
            change(w);
            if (refreshed && refreshed === RtCanon(w)) { unchanged = true; return; }
            const rules = w.routing.rules;
            const seen = new Set();
            for (const [i, old] of before.entries()) {
                if (!old.kind) continue;
                const r = old.rule;
                if (TkRuleKind(r) !== old.kind || !rules.includes(r)) {
                    if (tkEdits.delete(old.kind + ':slot')) dropped = true;
                    if (tkEdits.delete(old.kind + ':paper')) dropped = true;
                    continue;
                }
                // A named edit addresses the first exact rule only. Later rows
                // need the ordinary Rules save to keep their position and tray.
                if (seen.has(old.kind)) continue;
                seen.add(old.kind);
                if (count !== w.extras.length || rules[i] !== r) continue;
                if (r.to !== old.to) {
                    TkQueue(old.kind, { slot: TkInt(r.to, 0, 100) });
                    byName = true;
                } else if ((r.paperSize || '') !== old.paper) {
                    TkQueue(old.kind, { paper: RtRulePaperOf(r.paperSize) });
                    byName = true;
                }
            }
        }, rebuild, false, typing);
        if (dropped) TkStageEdits();
        if (byName || moved || unchanged) {
            for (const key of ['routing', 'extraPrinters']) {
                if (hasOwn(previous, key)) pendingSettings[key] = previous[key];
                else delete pendingSettings[key];
            }
        }
        if (moved) {
            ShowSaveFailure(['The rules changed in another dock. Check them and try again.']);
            RtBuild();
        }
        if (byName || moved || dropped || unchanged || rebuild) TkRender();
    };
}

// A setting as the page knows it now: an edit on its way, a save not confirmed yet, or what the core reported
function TkSetting(key) {
    if (tkByName && tkEdits.size) {
        if (key === 'ticketKinds') return TkKindView(TkBaseSetting(key), TkOrdered());
        if (key === 'routing') return TkView({ ticketKinds: TkBaseSetting('ticketKinds'), routing: TkBaseSetting(key) }).routing;
    }
    return TkBaseSetting(key);
}
function TkBaseSetting(key) {
    if (hasOwn(pendingSettings, key)) return pendingSettings[key];
    if (hasOwn(inFlight, key)) return inFlight[key].value;
    return pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, key) ? pbStatus.settings[key] : undefined;
}
// 3.4.0-beta.4 (the class of FU2.1, fixed for the printers by U8): the two lists are saved whole. A save that no status confirmed within its window can still reach
// the core later (Streamer.bot runs the action's commands one after the other). When the window ends the card shows what the core reported, as for any save nobody
// confirms, and the next edit of that list starts from the list that save carried while the core's list is still the one it was sent over (TkListStart). So an edit
// never sends a list without the change of a save that is still on its way. Once a status carries another list (the save landed, or a change made elsewhere),
// the edit starts from that list. A new connection starts from what the core reports.
const tkLate = Object.create(null);          // 'ticketKinds' or 'ticketIssuers' -> { base, sent }: the core's list when the save was made, and the list the save carried
function TkListStart(key) {
    if (hasOwn(pendingSettings, key)) return pendingSettings[key];
    if (hasOwn(inFlight, key)) return inFlight[key].value;
    const theirs = pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, key) ? pbStatus.settings[key] : undefined;
    // a kept save is there only while every status since showed the list it was sent over (TkLateSeen drops it otherwise): the edit keeps its change
    // (and only on the connection it was sent on: a connection that changed drops it, as RtLateForget of U8 for the printers)
    if (tkLate[key] && tk.turn === connectionTurn) return tkLate[key].sent;
    return theirs;
}
// Every status (as RtLateSeen of U8 for the printers): a kept save is dropped as soon as a status carries another list than the one it was sent over, which is
// the save having landed or a change made elsewhere. A later status that shows the old list again (another dock put it back) then never brings the kept save back.
function TkLateSeen() {
    for (const key of ['ticketKinds', 'ticketIssuers']) {
        const late = tkLate[key];
        if (!late) continue;
        const theirs = pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, key) ? pbStatus.settings[key] : undefined;
        if (CanonicalJson(theirs) !== late.base) delete tkLate[key];
    }
}
// edit: the list an edit starts from (TkListStart), else the list the card shows
function TkKinds(edit) {
    const v = edit && !tkByName ? TkListStart('ticketKinds') : TkSetting('ticketKinds');
    if (!Array.isArray(v)) return [];
    // Never turn a malformed status name into a different, valid target by clipping it.
    return v.slice(0, TK_MAX_KINDS).filter(k => isObj(k) && (!tkByName || TkKindName(k.name))).map(k => ({
        name: TkText(k.name, 20), word: TkText(k.word, 25), slot: TkInt(k.slot, 0, 100), highRoller: k.highRoller === true
    }));
}
function TkIssuers(edit) {
    const v = edit ? TkListStart('ticketIssuers') : TkSetting('ticketIssuers');
    if (!Array.isArray(v)) return [];
    return v.slice(0, TK_MAX_ISSUERS).filter(isObj).map(x => ({ id: TkText(x.id, 20), login: TkText(x.login, 25) }));
}
function TkBound(key) { const b = TK_BOUNDS[key]; const v = TkSetting(key); return v === undefined ? b[2] : TkInt(v, b[0], b[1]); }
function TkGiveWord() { return TkWord(TkSetting('ticketGiveWord')) || TK_DEFAULT_GIVE; }

function TkGiveWordEdit(el) {
    const text = el.value.trim();
    const word = text ? TkWord(text.startsWith('!') ? text : '!' + text) : TK_DEFAULT_GIVE;
    const kind = word !== TK_DEFAULT_GIVE && TkKinds(true).find(k => TkWord(k.word) === word);
    const error = $('tk-give-word-error');
    if (!word || kind) {
        error.textContent = !word ? 'A word is ! and 1 to 24 of the letters a to z, the digits and _.' :
            `The word ${word} belongs to the kind ${kind.name}. Pick another word.`;
        error.hidden = false;
        el.value = TkSetting('ticketGiveWord') || '';
        return;
    }
    error.hidden = true;
    el.value = word === TK_DEFAULT_GIVE ? '' : word;
    TkSave('ticketGiveWord', el.value);
}

// Records a change of ticket settings and saves it like every other setting (the 400 ms timer of app.js)
function TkSave(key, value) {
    if (key === 'ticketKinds' || key === 'ticketIssuers') {
        const theirs = pbStatus && isObj(pbStatus.settings) && hasOwn(pbStatus.settings, key) ? pbStatus.settings[key] : undefined;
        tkLate[key] = { base: CanonicalJson(theirs), sent: value };
    }
    pendingSettings[key] = value;
    TkScheduleSave();
}
function TkScheduleSave() {
    saveFailedNote = '';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(SaveSettings, 400);
    TkRender();
}

// ---- what the core says ----------------------------------------------------------------------------------------------------------

// Every status. The tickets object of a status from 3.4.0-beta.4 on, or null from an older Printer Bot.
function TkOnStatus(raw, reverted) {
    const t = isObj(raw) ? raw.tickets : null;
    const wasStopped = tk.status && tk.status.stopped;
    const reconnect = tk.turn !== connectionTurn;
    if (reconnect) { tk.lookupSample = ''; TkLookupRecovered(); }
    const accepted = TkAcceptLookup(t, true);
    const lookupStuck = accepted ? t.lookupStuck : reconnect ? null : tk.status?.lookupStuck;
    const commandSeen = !accepted && t?.lookupSample && !reconnect ? tk.status?.commandSeen :
        typeof t?.commandSeen === 'boolean' ? t.commandSeen : null;
    // clock (design rev 5, the owner's L1): the core's sentence while the PC clock is outside 2026 to 2160, '' while it is fine, null from a core that does not say
    // noBot (3.4.0-beta.5, L9): the core asked Streamer.bot and it has no Twitch bot account, so answers to issuers are not sent. Only true counts (an older core says nothing)
    tk.status = isObj(t) ? { on: t.on === true, stopped: t.stopped === true, interrupted: t.interrupted === true, noBot: t.noBot === true,
                             lookupStuck,
                             commandSeen,
                             clock: typeof t.clock === 'string' ? TkText(t.clock, 300) : null } : null;
    if (reconnect) {                        // a new connection: what was asked on the one before is asked again
        tk.turn = connectionTurn;
        delete tkLate.ticketKinds; delete tkLate.ticketIssuers;
        // Forget permission across connections, but the core can still be
        // waiting. If the reply was lost, allow one full challenge lifetime.
        for (const [req, pending] of tk.reqs) if (pending.cmd === 'ticketRemove' && pending.extra?.all) {
            TkRememberArm(req, pending);
        }
        if ([...tk.lateArms.values()].some(arm => arm.guardUntil > Date.now())) TkDelayRetry();
        tk.reqs.clear(); tk.busy.clear(); tk.token = null; tk.armedAt = 0;
        tk.resolve = null;
        TkClearViews();
    } else if (!tk.status || (tk.status.stopped && !wasStopped)) {
        TkClearViews();
    }
    TkLateSeen();
    if (!tk.status) { tk.found = null; tk.resolve = null; }
    TkRender(reverted);
    TkAskOpen();
}

function TkStateOf(s) {
    if (!isObj(s)) return null;
    return {
        on: s.on === true, stopped: s.stopped === true, why: TkText(s.why, 300), keepOffered: s.keepOffered === true,
        interrupted: TkInt(s.interrupted, 0, 1e9), pending: TkInt(s.pending, 0, 1e9), full: s.full === true,
        openPrints: TkInt(s.openPrints, 0, 1e9), maxOpen: TkInt(s.maxOpen, 0, 1e9),
        lookupStuck: typeof s.lookupStuck === 'boolean' ? s.lookupStuck : null,
        commandSeen: typeof s.commandSeen === 'boolean' ? s.commandSeen : null,
        future: Number.isInteger(s.future) && s.future >= 0 ? TkInt(s.future, 0, 1e9) : null,
        asOf: Date.parse(TkText(s.asOf, 40)), received: Date.now(),
        // T4c rev 3: whether tickets can be given and used now, and why not (switched off, stopped, or an import older than this version: design 4.3)
        ready: s.ready !== false, readyWhy: TkText(s.readyWhy, 300), clock: TkText(s.clock, 300),
    };
}
const TkViewerState = (v) => v === 'unreadable' || v === 'unknown' ? v : 'ok';

function TkListItem(x) {
    return { tk: TkHex32(x.tk), rid: TkId(x.rid), viewer: TkText(x.viewer, 25), viewerState: TkViewerState(x.viewerState), kind: TkText(x.kind, 20),
             left: TkInt(x.left, 0, 1000), n: TkInt(x.n, 0, 1000), by: TkBy(x.by), issuer: TkText(x.issuer, 25), at: TkText(x.at, 40), future: x.future === true };
}
const TK_TYPES = ['grant', 'use', 'remove', 'runout'];
const TK_USE_STATES = ['queued', 'finished', 'unverified', 'discarded', 'interrupted', 'pending', 'back'];
function TkHistoryItem(x) {
    const type = TK_TYPES.includes(x.type) ? x.type : '';
    // Older cores also said "finished" when a receipt was missing.
    const state = x.state === 'finished' && x.queuePrinted !== true ? 'unverified' : TK_USE_STATES.includes(x.state) ? x.state : '';
    return {
        type, at: TkText(x.at, 40), tk: TkHex32(x.tk), rc: TkHex32(x.rc), rid: TkId(x.rid), viewer: TkText(x.viewer, 25), viewerState: TkViewerState(x.viewerState),
        kind: TkText(x.kind, 20), n: TkInt(x.n, 0, 1000), by: TkBy(x.by), issuer: TkText(x.issuer, 25),
        state, sent: x.sent === true, giveBack: x.giveBack === true && (state === 'discarded' || state === 'interrupted'), checkPrinter: x.checkPrinter === true,
        backAt: TkText(x.backAt, 40), backWhy: x.backWhy === 'owner' || x.backWhy === 'refused' ? x.backWhy : '', newTicket: x.newTicket === true,
        // item 28 (design-I5b): a use whose receipt is gone from the print queue's journal without proof that it never printed. Only this one word is taken.
        why: x.why === 'unproven' ? 'unproven' : '',
    };
}

// The answers of the ticket commands (pb: ticketList, ticketHistory, ticketRemove, ticketGiveBack, ticketResolve, ticketGrant, ticketIssuerLookup, ticketConfirm)
function TkOnMessage(data) {
    if (!tk.status) return;                                  // a Printer Bot without tickets has no such answers
    const req = typeof data.req === 'string' ? data.req : '';
    const mine = req && tk.reqs.get(req);
    if (!mine) {
        if (data.pb === 'ticketConfirm') TkLateArm(req, data);
        return;
    }
    if (data.pb === 'ticketUnknown') {                       // T4c rev 2: the core does not know the command (an older core of beta.4): its sentence, and the button is free again
        tk.reqs.delete(req);
        if (mine.extra && mine.extra.gift) tk.gifts.delete(mine.extra.gift.key);
        if (mine.extra && mine.extra.busy) tk.busy.delete(mine.extra.busy);
        TkFailed(mine.cmd, TkText(data.text, 300) || 'Printer Bot does not know this command.');
        TkRender();
        return;
    }
    if (data.pb === 'ticketConfirm') { TkOnConfirm(data, mine); return; }
    if (data.pb !== mine.cmd) return;
    tk.reqs.delete(req);
    if (mine.extra && mine.extra.busy) tk.busy.delete(mine.extra.busy);
    const result = ['ok', 'none', 'refused', 'stopped', 'full', 'busy', 'bad', 'stale', 'partial'].includes(data.result) ? data.result : 'bad';
    const text = TkText(data.text, 300);
    const warn = result !== 'ok';
    if (data.pb === 'ticketList' || data.pb === 'ticketHistory') {
        const state = TkStateOf(data.state);
        if (warn || state?.stopped || !Array.isArray(data.items)) {
            const why = state?.stopped ? state.why : warn ? text : '';
            TkFailed(data.pb, why || 'Press Refresh to try again.', state);
            TkRender();
            return;
        }
        const part = TkPartOf(data.pb);
        const limit = part === 'list' ? TK_LIST_PAGES : TK_HISTORY_PAGES;
        const page = TkInt(data.page, 0, limit);
        const last = Math.max(0, TkInt(data.pages, 0, limit + 1) - 1);
        // The core echoes the requested page even if the last row just
        // disappeared. Remember a valid page for Refresh and correct once.
        tk[part + 'Page'] = Math.min(page, last);
        if (page > last && TkInt(data.total, 0, 1e9) > 0) {
            if (mine.extra.corrected) {
                tk.readErrors[part] = 'The page changed again. Press Refresh to try again.';
                TkRender();
            } else if (TkUsable()) {
                TkSend(data.pb, { page: last }, part + '-refresh', { corrected: true });
            } else TkRender();
            return;
        }
        tk.readErrors[part] = '';
        if (state) {
            tk.state = state;
            const accepted = TkAcceptLookup(data.state, mine.status === tk.status && !mine.lookupRecovered);
            if (accepted) tk.status.lookupStuck = state.lookupStuck;
            const current = data.state.lookupSample ? accepted : mine.status === tk.status;
            if (current && state.commandSeen !== null && state.on) tk.status.commandSeen = state.commandSeen;
        }
    }
    if (data.pb === 'ticketList') {
        const items = data.items.slice(0, TK_MAX_ITEMS).filter(isObj).map(TkListItem).filter(x => x.tk);
        tk.token = null; tk.armedAt = 0;
        const gen = result === 'ok' && typeof data.gen === 'string' && /^[0-9a-f]{16}$/.test(data.gen) ? data.gen : '';
        tk.list = { page: tk.listPage, pages: TkInt(data.pages, 0, TK_LIST_PAGES + 1), total: TkInt(data.total, 0, 1e9), items, gen, state: tk.state, received: Date.now() };
    } else if (data.pb === 'ticketHistory') {
        const items = data.items.slice(0, TK_MAX_ITEMS).filter(isObj).map(TkHistoryItem).filter(x => x.type);
        tk.history = { page: tk.historyPage, pages: TkInt(data.pages, 0, TK_HISTORY_PAGES + 1), total: TkInt(data.total, 0, 1e9), shorter: data.shorter === true, items };
    } else if (data.pb === 'ticketRemove') {
        tk.token = null; tk.armedAt = 0;
        if (mine.extra.all && result === 'ok') TkResetRetry();
        TkLine('list', text, warn);
        TkAskList(); if (tk.historyAsked || tk.readErrors.history) TkAskHistory();
    } else if (data.pb === 'ticketGiveBack') {
        TkLine('history', text, warn);
        TkAskHistory(); if (tk.listAsked || tk.readErrors.list) TkAskList();
    } else if (data.pb === 'ticketGrant') {
        const gift = mine.extra && mine.extra.gift;
        if (gift && result !== 'busy') tk.gifts.delete(gift.key);
        TkLookupLine('give', text, warn, mine);
        if (result === 'ok') {
            const box = $('tk-give-login');
            if (box && gift && mine.extra.loginEdit === tk.loginEdit &&
                TkTypedLogin(box.value) === gift.login && $('tk-give-kind').value === gift.kind &&
                Number($('tk-give-count').value) === gift.count) box.value = '';
            if (tk.listAsked || tk.readErrors.list) TkAskList();
        }
    } else if (data.pb === 'ticketIssuerLookup') {
        const id = TkId(data.id), login = TkLogin(data.login);
        tk.found = result === 'ok' && id && login ? { id, login, display: TkText(data.display, 64) } : null;
        TkLookupLine('issuer', tk.found ? '' : text || 'Not found on Twitch.', !tk.found, mine);
    } else if (data.pb === 'ticketResolve') {
        TkLine('banner', text, warn);
        const left = [];
        if (isObj(data.left)) for (const k of ['grant', 'spend', 'done', 'discarded', 'back', 'remove', 'runout', 'o', 'm', 'epoch', 'damaged', 'other']) {
            const n = TkInt(data.left[k], 0, 1e9);
            if (n > 0) left.push([k, n]);
        }
        // Keep names which tickets need attention. Only the open list can
        // supply their current balances and removal controls.
        const more = Array.isArray(data.more) ? data.more.slice(0, TK_MAX_ITEMS).filter(isObj).map(x => TkHex32(x.tk)).filter(Boolean) : [];
        tk.resolve = result === 'ok' ? { choice: data.choice === 'keep' ? 'keep' : 'none', left, more } : null;
        TkAskList(); if (tk.historyAsked || tk.readErrors.history) TkAskHistory();
    }
    TkRender();
}

function TkResetRetry() {
    if (tk.retryTimer !== null) clearTimeout(tk.retryTimer);
    tk.retryTimer = null;
}
function TkDelayRetry() {
    TkResetRetry();
    tk.retryTimer = setTimeout(() => { tk.retryTimer = null; TkRender(); }, TK_ARM_MS);
}

// A slow core may arm after the dock has timed out. Match only our own
// recent requests, and consume each late reply at most once.
function TkRememberArm(req, pending) {
    if (tk.lateArms.size >= 8) tk.lateArms.delete(tk.lateArms.keys().next().value);
    // A reconnect shortly after timeout can miss the late reply entirely.
    // Older IDs still match actual replies but no longer delay a clean reconnect.
    tk.lateArms.set(req, { gen: pending.extra.gen, guardUntil: Date.now() + TK_ANSWER_MS });
}
function TkLateArm(req, data) {
    const old = tk.lateArms.get(req);
    if (!old || data.cmd !== 'ticketRemove' || !TkHex32(data.token) || old.gen !== data.gen) return;
    tk.lateArms.delete(req);
    // The core can silently ignore a second first click. Retire only that
    // request, never a submitted confirmation or a different removal.
    for (const [id, pending] of tk.reqs) if (pending.cmd === 'ticketRemove' && pending.extra?.arm) {
        TkRememberArm(id, pending);
        tk.reqs.delete(id);
        tk.busy.delete(pending.extra.busy);
        tk.armedAt = 0; tk.token = null;
    }
    if (tk.lines.list === TK_NO_ANSWER) TkLine('list', '', false);
    TkDelayRetry();
    TkRender();
}

// Remove all: the token of its second click, or the word that the open tickets changed between the two clicks (nothing was removed)
function TkOnConfirm(data, mine) {
    if (data.cmd !== 'ticketRemove' || mine.cmd !== 'ticketRemove' || !mine.extra || !mine.extra.all) return;
    tk.reqs.delete(typeof data.req === 'string' ? data.req : '');
    tk.busy.delete(mine.extra.busy);
    if (data.changed === true) {
        TkResetRetry();
        tk.token = null; tk.armedAt = 0; tk.changedAt = Date.now();
        setTimeout(TkRender, TK_CHANGED_MS + 50);
        TkLine('list', 'The tickets changed. Nothing was removed. Check the refreshed list.', true);
        TkAskList();
        TkRender();
        return;
    }
    const token = TkHex32(data.token);
    const matches = token && data.gen === mine.extra.gen;
    if (matches) {
        // The core silently ignores a fresh first click while its challenge is live.
        // Receipt bounds the latest time it could have armed. This timer only
        // delays retries, never the original deadline for using the token.
        TkDelayRetry();
    }
    if (matches && tk.armedAt && Date.now() < tk.armedAt + TK_ARM_MS && tk.list && data.gen === tk.list.gen)
        tk.token = { token, gen: data.gen };
    else { tk.token = null; tk.armedAt = 0; }
    TkRender();
}

// ---- asking ----------------------------------------------------------------------------------------------------------------------

function TkCardOpen() { const box = $('tickets-box'); return !!box && box.open; }
function TkHistoryOpen() { const box = $('tk-history-box'); return !!box && box.open; }
// A broadcast can arrive before the action ID or this connection's key.
// Leave pages untouched so the requested status can load them once ready.
function TkUsable() { return !!tk.status && sbConnected && statusSeen && !!sessionKey && !!actionId; }

function TkStartRead(cmd, part) {
    // A mutation can request a replacement page while an older read is still in flight.
    for (const [id, pending] of tk.reqs) if (pending.cmd === cmd) {
        tk.reqs.delete(id);
        tk.busy.delete(pending.extra.busy);
    }
    tk[part] = null;
    tk.readErrors[part] = '';
}
function TkAskList() {
    // A mutation can finish while a restarted action is replacing its key.
    // Invalidate the old rows now. The next keyed status fills open pages.
    TkStartRead('ticketList', 'list');
    tk.token = null; tk.armedAt = 0;
    if (!TkUsable()) { TkRender(); return; }
    TkSend('ticketList', { page: tk.listPage }, 'list-refresh');
}
function TkAskHistory() {
    TkStartRead('ticketHistory', 'history');
    if (!TkUsable()) { TkRender(); return; }
    TkSend('ticketHistory', { page: tk.historyPage }, 'history-refresh');
}
// A new status fills untouched pages. Reopening may also retry a failed read.
function TkAskOpen(reopen = false) {
    if (!TkUsable() || !TkCardOpen()) return;
    if (!tk.listAsked && (reopen || !tk.readErrors.list)) TkAskList();
    if (TkHistoryOpen() && !tk.historyAsked && (reopen || !tk.readErrors.history)) TkAskHistory();
}

// ---- drawing ---------------------------------------------------------------------------------------------------------------------

const TkWhen = (iso) => { const d = new Date(iso); return iso && !isNaN(d.getTime()) ? d.toLocaleString() : ''; };
function TkAge(iso, now) {
    const d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    const sec = (now - d.getTime()) / 1000;
    if (sec < 0) return '';
    if (sec < 120) return 'just now';
    if (sec < 7200) return `${Math.round(sec / 60)} minutes ago`;
    if (sec < 172800) return `${Math.round(sec / 3600)} hours ago`;
    return `${Math.round(sec / 86400)} days ago`;
}
// A clock correction can cross a grant while its page stays open. Recheck displayed
// dates together, leaving the core's count for the pages we cannot see.
function TkFutureDates(list) {
    const rows = new Set();
    const state = tk.state?.future != null ? tk.state : list?.state;
    const newerHistory = state && state !== list?.state;
    // Streamer.bot can run on another PC. Use its clock for the snapshot and
    // elapsed dock time since receipt so a local clock correction still takes effect.
    const timed = Number.isFinite(state?.asOf);
    const reading = timed ? state.asOf : state?.received;
    const now = Date.now() + (timed ? state.asOf - state.received : 0);
    let unseen = state?.future ?? 0;
    if (list) for (const x of list.items) {
        const at = Date.parse(x.at);
        if (!Number.isFinite(at)) continue;
        // History includes the new total, but no per-ticket flags. Subtract the
        // visible dates at that reading before adding those still in the future.
        const legacyWarning = !timed && x.future && at <= list.received && (!newerHistory || state.future > 0);
        if (newerHistory ? at > reading || legacyWarning : x.future) unseen--;
        if (at > now || legacyWarning) rows.add(x);
    }
    return { rows, now, total: Math.max(0, unseen) + rows.size };
}
function TkAssignmentDate(x, dates) {
    const date = TkWhen(x.at);
    if (!date) return '';
    if (dates.rows.has(x)) return date + ' (future date, check the PC clock)';
    const age = TkAge(x.at, dates.now);
    return age ? `${date} (${age})` : date;
}
function TkViewerLabel(x) {
    if (x.viewerState === 'unreadable') return `name not readable (id ${x.rid})`;
    if (x.viewerState === 'unknown' || !x.viewer) return `id ${x.rid} (name not known)`;
    return x.viewer;
}
function TkIssuerLabel(x) {
    if (x.by === 'dock') return 'the dock';
    if (x.by === 'giveback') return 'Give back';
    return x.issuer || `removed issuer ${x.by}`;
}
// Let long logins and kind names break at underscores before splitting a
// word. A wbr leaves copied text and the accessible name unchanged.
function TkNameParts(value) {
    const parts = [];
    for (const part of value.split(/(_+)/)) {
        parts.push(part);
        if (part.startsWith('_')) parts.push(h('wbr'));
    }
    return parts;
}
const TkPrints = (n) => n === 1 ? '1 print' : `${n.toLocaleString('en-US')} prints`;

function TkButton(key, label, hint, onClick, extra) {
    const b = h('button', Object.assign({ type: 'button', class: 'small-button', 'data-tk': key }, hint ? { title: hint } : null, extra || null), label);
    if (tk.busy.has(key) || (key.startsWith('remove-') && tk.busy.has('remove'))) b.disabled = true;
    b.addEventListener('click', onClick);
    return b;
}
function TkNote(part) {
    const text = tk.lines[part];
    return text ? h('p', { class: 'care-text' + (tk.lineWarn[part] ? ' warn' : ''), 'data-tk-line': part, role: 'status' }, text) : null;
}
// Fills a holder only when what it shows changed, so a list is not made again on every status
function TkFill(el, key, sig, build) {
    if (!el || tk.sigs[key] === sig) return;
    tk.sigs[key] = sig;
    el.replaceChildren(...build().filter(k => k !== null && k !== undefined));
}

function TkInit() {
    if (tk.init) return;
    tk.init = true;
    const box = $('tickets-box');
    box.open = store.get('pbTicketsOpen') === '1';
    box.addEventListener('toggle', () => {
        store.set('pbTicketsOpen', box.open ? '1' : '0');
        TkAskOpen(true);
    });
    const body = $('tickets-body');

    // the switches and the bounds: elements made once, so what is typed stays while the rest is drawn again
    const sw = (id, label, describe) => h('div', { class: 'setting' },
        h('div', null, h('label', { class: 'setting-label', for: id }, label), describe ? h('div', { class: 'setting-description', id: id + '-description' }, describe) : null),
        h('label', { class: 'switch' }, h('input', Object.assign({ type: 'checkbox', id }, describe ? { 'aria-describedby': id + '-description' } : null)), h('span', { class: 'slider' })));
    const bound = (key, label, describe) => {
        const b = TK_BOUNDS[key];
        return h('div', { class: 'setting tk-bound' },
            h('div', null, h('label', { class: 'setting-label', for: 'tk-' + key }, label), h('div', { class: 'setting-description', id: 'tk-' + key + '-description' }, describe),
              h('div', { class: 'field-error', id: 'tk-' + key + '-error', role: 'alert', hidden: '' })),
            h('input', { type: 'number', id: 'tk-' + key, min: String(b[0]), max: String(b[1]), step: '1', 'aria-describedby': 'tk-' + key + '-description' }));
    };
    body.append(
        h('p', { id: 'tk-old', class: 'hint', hidden: '' }, TK_OLD_LINE),
        h('div', { id: 'tk-main', hidden: '' },
            h('div', { id: 'tk-banner', class: 'tk-banner', hidden: '' }),
            h('p', { id: 'tk-clock', class: 'care-text warn', role: 'status', hidden: '' }),
            h('p', { id: 'tk-ready', class: 'care-text warn', role: 'status', hidden: '' }),
            h('p', { id: 'tk-setup', class: 'care-text warn', hidden: '' }, TK_SETUP),
            h('p', { id: 'tk-interrupted', class: 'care-text warn', hidden: '' }, 'A free print was interrupted. Open History to give it back.'),
            h('p', { id: 'tk-full', class: 'care-text warn', hidden: '' }, 'Tickets are full: new tickets, removes and gives back wait until the tickets file has room again.'),
            sw('tk-on', 'Free-print tickets', 'Issuers give viewers free prints in chat.'),
            h('p', { id: 'tk-bot', class: 'hint' }, 'Replies to issuers need a Twitch bot account. Tickets work without one.'),
            sw('tk-answers', 'Answer issuers in chat', 'Printer Bot tells an issuer in chat whether a gift worked, at most 20 answers a minute. Viewers get no answers.'),
            h('p', { id: 'tk-nobot', class: 'care-text warn', hidden: '' }, TK_NOBOT_LINE),
            h('div', { class: 'setting stack-narrow', id: 'tk-give-word-row', hidden: '' },
                h('div', null, h('label', { class: 'setting-label', for: 'tk-give-word' }, 'Word to give tickets'),
                    h('div', { class: 'setting-description', id: 'tk-give-word-description' }, 'Start with ! followed by 1 to 24 letters A-Z, digits or underscores. Leave blank for !giveprint. Your word stays the same when you import Printer Bot again.'),
                    h('div', { class: 'field-error', id: 'tk-give-word-error', role: 'alert', hidden: '' })),
                h('input', { type: 'text', id: 'tk-give-word', placeholder: TK_DEFAULT_GIVE, maxlength: '25',
                    'aria-describedby': 'tk-give-word-description tk-give-word-error', autocomplete: 'off', spellcheck: 'false' })),
            h('h3', null, 'Kinds'),
            h('p', { class: 'hint', id: 'tk-kinds-hint' }),
            h('p', { class: 'hint', id: 'tk-kinds-hr-hint' }, 'High Roller: a free print of the kind prints like a High Roller cheer, with its styled text and pictures, on the printers that allow High Roller prints. Off by default.'),
            h('div', { id: 'tk-kinds' }),
            h('div', { class: 'tk-form', id: 'tk-kind-add' },
                h('input', { type: 'text', id: 'tk-kind-name', placeholder: 'name, for example sticker', 'aria-label': 'Name of the new kind', maxlength: '20', autocomplete: 'off', spellcheck: 'false' }),
                h('input', { type: 'text', id: 'tk-kind-word', placeholder: '!word', 'aria-label': 'Word of the new kind', maxlength: '25', autocomplete: 'off', spellcheck: 'false' }),
                h('button', { type: 'button', class: 'small-button', id: 'tk-kind-add-button', 'data-tk': 'kind-add' }, 'Add kind')),
            h('div', { id: 'tk-kinds-line' }),
            h('h3', null, 'Issuers'),
            h('p', { class: 'hint', id: 'tk-issuers-hint' }),
            h('p', { class: 'care-text warn tk-stuck', 'data-tk-stuck': 'issuers', hidden: '' }, TK_STUCK_TEXT),
            h('div', { id: 'tk-issuers' }),
            h('div', { class: 'tk-form', id: 'tk-issuer-add' },
                h('input', { type: 'text', id: 'tk-issuer-login', placeholder: 'Twitch name', 'aria-label': 'Twitch name of the new issuer', maxlength: '26', autocomplete: 'off', spellcheck: 'false' }),
                h('button', { type: 'button', class: 'small-button', id: 'tk-issuer-lookup', 'data-tk': 'issuer-lookup' }, 'Look up')),
            h('div', { id: 'tk-issuer-found' }),
            bound('ticketMaxPerGrant', 'Most prints in one gift', 'From 1 to 1,000.'),
            bound('ticketMaxOpen', 'Unused prints in all', 'From 1 to 16,000. A gift that would pass it is refused.'),
            bound('ticketMaxPerViewer', 'Unused prints per viewer', 'From 1 to 1,000.'),
            h('p', { class: 'care-text muted' }, 'Tickets do not expire. Earlier expirations stay in effect.'),
            h('div', { id: 'tk-give-part' },
                h('h3', null, 'Give tickets'),
                h('p', { class: 'care-text warn tk-stuck', 'data-tk-stuck': 'give', hidden: '' }, TK_STUCK_TEXT),
                h('div', { class: 'tk-form' },
                    h('input', { type: 'text', id: 'tk-give-login', placeholder: 'Twitch name', 'aria-label': 'Twitch name of the viewer', maxlength: '26', autocomplete: 'off', spellcheck: 'false' }),
                    h('select', { id: 'tk-give-kind', 'aria-label': 'Kind' }),
                    h('label', { for: 'tk-give-count' }, 'Prints ',
                        h('input', { type: 'number', id: 'tk-give-count', min: '1', step: '1', value: '1' })),
                    h('button', { type: 'button', class: 'small-button', id: 'tk-give-button', 'data-tk': 'give' }, 'Give')),
                h('div', { id: 'tk-give-line' })),
            h('div', { id: 'tk-list-part' },
                h('details', { id: 'd7-open', class: 'advanced' },
                    h('summary', null, h('h3', null, 'Open tickets', h('span', { id: 'd7-count', class: 'muted' }))),
                    h('div', { id: 'tk-list', class: 'details-body', tabindex: '-1', role: 'group', 'aria-label': 'Open tickets' }))),
            h('details', { id: 'tk-history-box', class: 'advanced' },
                h('summary', { id: 'tk-history-title' }, 'History (30 days)'),
                h('div', { class: 'details-body', id: 'tk-history' }))));

    $('tk-on').addEventListener('change', (e) => TkSave('ticketsOn', e.target.checked));
    $('tk-answers').addEventListener('change', (e) => TkSave('ticketChatAnswers', e.target.checked));
    $('tk-give-word').addEventListener('change', e => TkGiveWordEdit(e.target));
    for (const key of Object.keys(TK_BOUNDS)) $('tk-' + key).addEventListener('change', (e) => TkBoundEdit(key, e.target));
    $('tk-kind-add-button').addEventListener('click', TkKindAdd);
    $('tk-issuer-lookup').addEventListener('click', TkIssuerLookup);
    $('tk-give-login').addEventListener('input', () => { tk.loginEdit++; });
    $('tk-give-kind').addEventListener('change', TkRenderGive);
    $('tk-give-button').addEventListener('click', TkGive);
    const list = $('d7-open');
    list.open = store.get('pbTicketListOpen') === '1';
    list.addEventListener('toggle', () => {
        if (tk.listAutoOpen && list.open) return;
        tk.listAutoOpen = '';
        store.set('pbTicketListOpen', list.open ? '1' : '0');
    });
    $('tk-history-box').addEventListener('toggle', () => {
        if (TkHistoryOpen() && TkUsable() && !tk.historyAsked) TkAskHistory();
    });
    body.addEventListener('focusout', () => setTimeout(TkRender, 0));          // a list held back while a box of it had the focus is drawn now
}

// 3.4.0-beta.5 (U5 item 3, L9): the line by the switch Answer issuers in chat when Streamer.bot has no Twitch bot account (answers go as the bot account only)
const TK_NOBOT_LINE = 'No answers are sent: Streamer.bot has no Twitch bot account. Set one up in Streamer.bot (Platforms, Twitch, Accounts), or answers go only to the log.';

function TkRender(reverted = {}) {
    if (typeof $ !== 'function' || !$('tickets-body')) return;
    TkInit();
    const t = tk.status;
    $('tk-old').hidden = !!t;
    $('tk-main').hidden = !t;
    const hint = $('tickets-hint');
    if (!t) { if (hint) hint.textContent = ''; return; }
    const st = tk.state;
    const stopped = t.stopped;
    if (hint) hint.textContent = stopped ? ' \u00b7 stopped' : t.interrupted ? ' \u00b7 a print was interrupted' : t.on ? ' \u00b7 on' : ' \u00b7 off';
    // A healthy status clears a cached warning. Older cores may only report it with a list.
    const stuck = t.lookupStuck ?? st?.lookupStuck;
    document.querySelectorAll('#tickets-body [data-tk-stuck]').forEach(el => { el.hidden = !stuck; });
    const commandSeen = t.commandSeen ?? (st?.on ? st.commandSeen : null);
    $('tk-setup').hidden = !(t.on && !stopped && commandSeen === false);
    $('tk-interrupted').hidden = !t.interrupted || stopped;
    $('tk-full').hidden = !(st && st.full) || stopped;
    $('tk-nobot').hidden = !(t.noBot && TkSetting('ticketChatAnswers') !== false);      // 3.4.0-beta.5 (L9): shown while answers are on and there is no bot account
    // the PC clock (L1): beside the stopped reason, from the status, or from the last list answer of a core whose status does not say
    const dates = TkFutureDates(tk.list);
    const future = !stopped && !st?.stopped ? dates.total : 0;
    const clock = (t.clock !== null ? t.clock : st ? st.clock : '') || (future ?
        (future === 1 ? 'One open ticket has a future date.' : `${future} open tickets have future dates.`) +
        ' Check the PC clock. These dates do not prevent printing.' : '');
    $('tk-clock').textContent = clock;
    $('tk-clock').hidden = !clock;
    // why tickets cannot be given or used now (an import older than this version, design 4.3): the stopped banner says its own reason
    const why = st && st.on && !st.ready && !stopped ? st.readyWhy : '';
    $('tk-ready').textContent = why;
    $('tk-ready').hidden = !why;

    // the settings: a box being typed in, or with an edit not confirmed yet, keeps what it shows
    const set = (id, key, value, check) => {
        const el = $(id);
        if ((el === document.activeElement && !reverted[key]) || hasOwn(pendingSettings, key) || hasOwn(inFlight, key)) return;
        if (check) el.checked = !!value; else if (el.value !== String(value)) el.value = String(value);
    };
    set('tk-on', 'ticketsOn', TkSetting('ticketsOn') === true, true);
    set('tk-answers', 'ticketChatAnswers', TkSetting('ticketChatAnswers') !== false, true);
    $('tk-give-word-row').hidden = typeof pbStatus?.settings?.ticketGiveWord !== 'string';
    set('tk-give-word', 'ticketGiveWord', TkSetting('ticketGiveWord') || '', false);
    const word = TkGiveWord();
    $('tk-setup').textContent = word === TK_DEFAULT_GIVE ? TK_SETUP : TK_SETUP + ` Issuers give tickets with ${word}.`;
    $('tk-on-description').textContent = `Issuers give viewers free prints in chat with ${word} @name kind count. A viewer uses one with the word of its kind, for example !sticker hello.`;
    $('tk-kinds-hint').textContent = `Each kind has a name (used in ${word}), the word a viewer types to use it, and the printer it prints on. At most 16.`;
    $('tk-issuers-hint').textContent = `These Twitch accounts can give tickets with ${word}. Printer Bot knows each by its Twitch ID, so a rename changes nothing. At most 100.`;
    for (const key of Object.keys(TK_BOUNDS)) set('tk-' + key, key, TkBound(key), false);
    $('tk-give-count').max = String(TkBound('ticketMaxPerGrant'));

    TkRenderBanner(stopped, st);
    if (reverted.ticketKinds) tk.sigs.kinds = null; // a focused checkbox may have changed without a render
    TkRenderKinds(reverted.ticketKinds);
    TkRenderIssuers();
    TkRenderGive();
    $('tk-give-part').hidden = stopped;
    $('tk-list-part').hidden = stopped;
    $('tk-history-box').hidden = stopped;
    TkRenderList(dates, clock);
    TkRenderHistory();
}

function TkRenderBanner(stopped, st) {
    const el = $('tk-banner');
    const r = tk.resolve;
    const show = stopped || !!r || !!tk.lines.banner;
    el.hidden = !show;
    const canRemove = !stopped && !!tk.list;
    TkFill(el, 'banner', JSON.stringify([stopped, st && st.stopped, st && st.why, st && st.keepOffered, r, canRemove, tk.lines.banner, tk.readErrors.list, tk.busy.has('list-refresh'), tk.busy.has('resolve'), tk.busy.has('remove')]), () => {
        const out = [];
        if (stopped && !st?.stopped) {
            out.push(h('p', { class: 'care-text warn' }, tk.readErrors.list || 'Free-print tickets are stopped. Checking the tickets file.'));
            out.push(TkButton('list-refresh', 'Refresh', 'Check the tickets file before choosing a recovery option', TkAskList));
        } else if (stopped) {
            out.push(h('p', { class: 'care-text warn', 'data-tk-line': 'stopped' }, 'Free-print tickets are stopped: nothing is given or used until you choose.' + (st && st.why ? ' ' + st.why : '')));
            const row = h('div', { class: 'care-buttons' });
            if (st && st.keepOffered) row.append(TkButton('resolve-keep', 'Keep the tickets that still read', 'Reads what is still whole, leaves out the damaged records and shows what was left out', () => TkResolve('keep')));
            row.append(TkButton('resolve-none', 'Start with no tickets', 'Starts a new tickets file with no ticket. The damaged file is kept beside it.', () => TkResolve('none')));
            if (tk.busy.has('resolve')) row.querySelectorAll('button').forEach(b => { b.disabled = true; });
            out.push(row);
            if (st && st.keepOffered) out.push(h('p', { class: 'care-text', 'data-tk-line': 'keep-note' }, 'Damage can hide a use or a return. Kept tickets may show too many or too few prints.'));
        }
        out.push(TkNote('banner'));
        if (r && r.choice === 'keep') {
            out.push(h('p', { class: 'care-text', 'data-tk-line': 'left' }, r.left.length ? 'Left out: ' + r.left.map(([k, n]) => `${n} ${k}`).join(', ') + '.' : 'Nothing was left out.'));
            if (r.more.length) {
                const shown = tk.list;
                const uncertain = new Set(r.more);
                const rows = (shown?.items || []).filter(x => uncertain.has(x.tk));
                out.push(h('p', { class: 'care-text warn' }, 'Check for missing or extra prints before removing any credit.' +
                    (shown?.pages > 1 ? ' Review each page of open tickets for uncertain balances.' : '')));
                if (rows.length) out.push(h('ul', { class: 'tk-items', 'data-tk-list': 'more' }, ...rows.map(x => h('li', { class: 'tk-item' },
                    h('span', { class: 'tk-who' }, TkViewerLabel(x)), ` ${x.kind}, ${TkPrints(x.left)} left `,
                    canRemove ? TkButton('remove-one', 'Remove', 'Removes every print left on this ticket', () => { if (tk.resolve === r && tk.list === shown) TkRemove({ tk: x.tk }); }, { 'data-id': x.tk }) : null))));
            }
        }
        return out;
    });
}

function TkPrinterCount() {
    const extras = TkBaseSetting('extraPrinters');
    if (tkByName && Array.isArray(extras)) return Math.min(1 + extras.length, 100);
    return pbStatus && Array.isArray(pbStatus.printers) && pbStatus.printers.length ? Math.min(pbStatus.printers.length, 100) : 1;
}
function TkPrinterLabel(slot) {
    if (slot === 0) return 'No printer';
    if (slot > TkPrinterCount()) return `Printer ${slot} (not set up)`;
    try { if (typeof RtPickLabel === 'function') return 'Printer ' + RtPickLabel(slot); } catch (e) { }
    return `Printer ${slot}`;
}

function TkKindPaperText(slot, count) {
    if (!slot || slot > count) return '-';
    try {
        if (!RtSetUp(slot)) return '-';
        const c = RtConfigOf(slot);
        if (c.mode === 'windows' || c.mode === 'png') return tkByName ? null : TkText(RtPaperText(c, slot), 64);
        if (c.mode === 'escpos' || c.mode === 'vc500w') return TkText(RtPaperText(c, slot), 64);
    } catch (e) { }
    return '-';
}

function TkRenderKinds(printerChanged) {
    const el = $('tk-kinds');
    if (!printerChanged && el.contains(document.activeElement) && document.activeElement.tagName !== 'BUTTON') return;      // being edited: drawn when the focus leaves
    // A refusal can arrive while the operator is typing the next word.
    // Preserve that draft by kind name across the forced redraw.
    const draft = document.activeElement?.dataset?.tkDraftKind ? document.activeElement : null;
    const kinds = TkKinds();
    const count = TkPrinterCount();
    const labels = [];
    const unavailable = [];
    for (let s = 0; s <= count; s++) {
        labels.push(TkPrinterLabel(s));
        unavailable.push(s > 0 && !RtSetUp(s));
    }
    const routing = TkSetting('routing');
    const papers = new Map();
    for (const r of isObj(routing) && Array.isArray(routing.rules) ? routing.rules.slice(0, 300) : []) {
        const kind = TkRuleKind(r);
        if (kind && !papers.has(kind)) papers.set(kind, ['letter', '4x6'].includes(r.paperSize) ? r.paperSize : '');
    }
    const sizes = kinds.map(k => papers.get(k.name) || '');
    const texts = kinds.map(k => TkKindPaperText(count === 1 ? 1 : k.slot, count));
    TkFill(el, 'kinds', JSON.stringify([kinds, labels, unavailable, sizes, texts, tk.lines.kinds]), () => {
        const rows = kinds.map((k, i) => {
            let printer, paper;
            if (count === 1) {
                printer = h('span', { class: 'tk-kind-printer' }, labels[1].replace(/^Printer 1: /, ''));
            } else {
                const slots = labels.map((label, s) => {
                    const option = h('option', { value: String(s) }, label);
                    option.disabled = unavailable[s];
                    return option;
                });
                if (k.slot > count) slots.push(h('option', { value: String(k.slot) }, TkPrinterLabel(k.slot)));
                printer = h('select', { 'data-tk-kind-slot': String(i), 'aria-label': 'Printer of ' + k.name }, ...slots);
                printer.value = String(k.slot);
                printer.addEventListener('change', () => {
                    TkKindEdit(k.name, { slot: TkInt(printer.value, 0, 100) });
                    if (tkByName && document.activeElement === printer) {
                        // Offer the new printer's paper as soon as it is picked.
                        TkRenderKinds(true);
                        const next = el.querySelector('[data-tk-kind-slot="' + i + '"]');
                        if (next) next.focus({ preventScroll: true });
                    }
                });
            }
            if (texts[i] === null) {
                paper = h('select', { class: 'tk-paper', 'aria-label': 'Paper of ' + k.name },
                    h('option', { value: '' }, "The printer's paper"),
                    h('option', { value: 'letter' }, 'Letter'),
                    h('option', { value: '4x6' }, '4 x 6 in card'));
                paper.value = sizes[i];
                paper.addEventListener('change', () => TkKindPaper(k.name, paper.value));
            } else {
                paper = h('span', { class: 'tk-paper' }, texts[i]);
            }
            const word = h('input', { type: 'text', value: k.word, 'data-tk-kind-word': String(i), 'aria-label': 'Word of ' + k.name, maxlength: '25', autocomplete: 'off', spellcheck: 'false' });
            word.addEventListener('input', () => { word.dataset.tkDraftKind = k.name; });
            word.addEventListener('change', () => {
                delete word.dataset.tkDraftKind;
                TkKindEdit(k.name, { word: word.value });
            });
            const remove = TkButton('kind-remove', 'Remove', 'Removes this kind. Open tickets of it cannot be used while it is gone.', () => TkKindRemove(k.name), { 'data-index': String(i) });
            // 3.4.0-beta.5 (U6): the kind's High Roller option, off by default
            const hr = h('input', { type: 'checkbox', 'data-tk-kind-hr': String(i), 'aria-label': 'High Roller prints of ' + k.name, 'aria-describedby': 'tk-kinds-hr-hint' });
            hr.checked = k.highRoller === true;
            hr.addEventListener('change', () => TkKindEdit(k.name, { highRoller: hr.checked === true }));
            const hrLabel = h('label', { class: 'tk-kind-hr' }, hr, ' High Roller');
            const row = h('div', { class: 'tk-kind', 'data-tk-kind': String(i) }, h('span', { class: 'tk-kind-name' }, k.name || '(no name)'), word, printer, paper, hrLabel, remove);
            const wrap = [row];
            if (count > 1 && !k.slot) wrap.push(h('p', { class: 'care-text warn', 'data-tk-kind-note': 'printer' }, `${k.name || 'This kind'} has no printer of its own: its free prints go where your printer rules send a channel point reward, or to the printer for everything else.`));
            return h('div', { class: 'tk-kind-block' }, ...wrap);
        });
        if (!kinds.length) rows.push(h('p', { class: 'care-text' }, 'No kinds. Add one below.'));
        return rows;
    });
    if (draft && !draft.isConnected) {
        const i = kinds.findIndex(k => k.name === draft.dataset.tkDraftKind);
        const next = el.querySelector('[data-tk-kind-word="' + i + '"]');
        if (next) {
            next.value = draft.value;
            next.dataset.tkDraftKind = kinds[i].name;
            next.focus({ preventScroll: true });
            next.setSelectionRange(draft.selectionStart, draft.selectionEnd);
        }
    }
    TkFill($('tk-kinds-line'), 'kinds-line', JSON.stringify([tk.lines.kinds, tk.lineWarn.kinds]), () => [TkNote('kinds')]);
    $('tk-kind-add-button').disabled = kinds.length >= TK_MAX_KINDS;
}

// The checks of design 3.1 for a list of kinds: names 1 to 20 of a-z 0-9 - _ and unique, words ! and 1 to 24 of a-z 0-9 _, unique without case
function TkKindsProblem(kinds) {
    const names = new Set(), words = new Set();
    for (const k of kinds) {
        if (!TkKindName(k.name)) return 'A name is 1 to 20 of the letters a to z, the digits and - or _.';
        if (!TkWord(k.word)) return 'A word is ! and 1 to 24 of the letters a to z, the digits and _.';
        if (names.has(k.name)) return `There is a kind ${k.name} already.`;
        if (words.has(k.word.toLowerCase())) return `The word ${k.word.toLowerCase()} is taken by another kind.`;
        names.add(k.name); words.add(k.word.toLowerCase());
    }
    if (kinds.length > TK_MAX_KINDS) return 'At most 16 kinds.';
    return '';
}
function TkKindsSave(kinds, name, change) {
    const word = TkWord(change?.word || change?.exists?.word);
    const problem = word && (word === TK_DEFAULT_GIVE || word === TkGiveWord()) ?
        `The word ${word} is reserved for giving tickets. Pick another word.` : TkKindsProblem(kinds);
    if (problem) { TkLine('kinds', problem, true); TkRender({ ticketKinds: true }); return false; }
    TkLine('kinds', '', false);
    if (tkByName) {
        TkQueue(name, change);
        TkSyncRules();
        if (typeof working !== 'undefined' && working) { RtBuild(); RtRefreshWords(); }
        TkScheduleSave();
        return true;
    }
    TkSave('ticketKinds', kinds.map(k => ({ name: k.name, word: k.word.toLowerCase(), slot: k.slot, highRoller: k.highRoller === true })));
    if (typeof working !== 'undefined' && working && rtCheckSig) RtBuildCheck();
    return true;
}
function TkKindEdit(name, change) {
    const kinds = TkKinds(true);
    const k = kinds.find(item => item.name === name);
    if (!k) return;
    if (hasOwn(change, 'word')) change = { word: str(change.word, 30).trim().toLowerCase() };
    else if (hasOwn(change, 'slot')) change = { slot: TkInt(change.slot, 0, 100) };
    else if (hasOwn(change, 'highRoller')) change = { highRoller: change.highRoller === true };
    else return;
    Object.assign(k, change);
    TkKindsSave(kinds, name, change);
}
function TkKindPaper(name, value) {
    if (!tkByName || !TkKindName(name) || !['', 'letter', '4x6'].includes(value)) return;
    const kinds = TkKinds(true);
    const k = kinds.find(item => item.name === name);
    const count = TkPrinterCount();
    const single = count === 1;
    if (!k || TkKindPaperText(single ? 1 : k.slot, count) !== null) {
        TkLine('kinds', 'The paper was not saved. This kind or its printer has changed. Check the list.', true);
        tk.sigs.kinds = null;
        TkRenderKinds(true);
        return;
    }
    TkKindsSave(kinds, name, single ? { slot: 1, paper: value } : { paper: value });
}
function TkKindRemove(name) {
    const kinds = TkKinds(true);
    const i = kinds.findIndex(k => k.name === name);
    if (i < 0) return;
    kinds.splice(i, 1);
    TkKindsSave(kinds, name, { exists: { remove: true } });
}
function TkKindAdd() {
    const kinds = TkKinds(true);
    if (kinds.length >= TK_MAX_KINDS) return;
    const name = str($('tk-kind-name').value, 30).trim().toLowerCase();
    let word = str($('tk-kind-word').value, 30).trim();
    if (word && !word.startsWith('!')) word = '!' + word;
    kinds.push({ name, word, slot: 0, highRoller: false });
    if (TkKindsSave(kinds, name, { exists: { add: true, word: word.toLowerCase() } })) { $('tk-kind-name').value = ''; $('tk-kind-word').value = ''; }
}

function TkBoundEdit(key, el) {
    const b = TK_BOUNDS[key];
    const err = $('tk-' + key + '-error');
    const text = str(el.value, 20).trim();
    if (!/^[0-9]{1,6}$/.test(text)) {
        err.textContent = `A whole number from ${b[0].toLocaleString('en-US')} to ${b[1].toLocaleString('en-US')}.`;
        err.hidden = false;
        el.value = String(TkBound(key));
        return;
    }
    err.hidden = true;
    const n = TkInt(text, b[0], b[1]);                       // the core clamps the same way (design 3.1)
    el.value = String(n);
    TkSave(key, n);
}

function TkRenderIssuers() {
    const issuers = TkIssuers();
    TkFill($('tk-issuers'), 'issuers', JSON.stringify(issuers), () => {
        if (!issuers.length) return [h('p', { class: 'care-text' }, 'No issuers yet.')];
        return [h('ul', { class: 'tk-items', 'data-tk-list': 'issuers' }, ...issuers.map(x => h('li', { class: 'tk-item' },
            h('span', { class: 'tk-who' }, x.login || '(no name)'), ' ', h('span', { class: 'muted' }, `(id ${x.id})`), ' ',
            TkButton('issuer-remove', 'Remove', 'This account can no longer give tickets. Tickets it gave stay.', () => TkIssuerRemove(x.id), { 'data-id': x.id }))))];
    });
    $('tk-issuer-lookup').disabled = tk.busy.has('issuer-lookup') || issuers.length >= TK_MAX_ISSUERS;
    const f = tk.found;
    const word = TkGiveWord();
    TkFill($('tk-issuer-found'), 'found', JSON.stringify([f, tk.lines.issuer, tk.lineWarn.issuer, word]), () => {
        const out = [TkNote('issuer')];
        if (f) {
            out.push(h('p', { class: 'care-text', 'data-tk-line': 'found' }, `Found ${f.display || f.login} (${f.login}, Twitch id ${f.id}).`));
            out.push(h('div', { class: 'care-buttons' },
                TkButton('issuer-add', 'Add as issuer', 'Lets this account give tickets with ' + word, TkIssuerAdd),
                TkButton('issuer-cancel', 'Cancel', '', () => { tk.found = null; TkRender(); })));
        }
        return out;
    });
}
function TkIssuerLookup() {
    const login = TkTypedLogin($('tk-issuer-login').value);
    tk.found = null;
    if (!login) { TkLine('issuer', 'A Twitch name is 1 to 25 of the letters a to z, the digits and _.', true); TkRender(); return; }
    TkLine('issuer', 'Looking up ' + login + '\u2026', false);
    TkSend('ticketIssuerLookup', { login }, 'issuer-lookup');
}
function TkIssuerAdd() {
    const f = tk.found;
    if (!f) return;
    const issuers = TkIssuers(true);
    if (issuers.some(x => x.id === f.id)) { TkLine('issuer', `${f.login} is an issuer already.`, true); tk.found = null; TkRender(); return; }
    if (issuers.length >= TK_MAX_ISSUERS) { TkLine('issuer', 'At most 100 issuers.', true); TkRender(); return; }
    issuers.push({ id: f.id, login: f.login });
    tk.found = null;
    $('tk-issuer-login').value = '';
    TkLine('issuer', `${f.login} can give tickets now.`, false);
    TkSave('ticketIssuers', issuers);
}
function TkIssuerRemove(id) {
    const issuers = TkIssuers(true);
    const left = issuers.filter(x => x.id !== id);
    if (left.length === issuers.length) return;
    TkLine('issuer', '', false);
    TkSave('ticketIssuers', left);
}

function TkGiftKinds() {
    const list = TkSetting('ticketKinds');
    return Array.isArray(list) ? list.slice(0, TK_MAX_KINDS).filter(isObj).map(k => TkKindName(k.name)).filter(Boolean) : [];
}
function TkRenderGive() {
    const names = TkGiftKinds();
    const select = $('tk-give-kind');
    const sig = JSON.stringify(names);
    const was = select.value;
    if (tk.sigs.giveKinds !== sig && (select !== document.activeElement || !names.includes(was))) {
        // Default only on the initial render. After a removal even an empty
        // list followed by a refill must wait for the operator to choose.
        const choice = tk.sigs.giveKinds === undefined ? names[0] : names.includes(was) ? was : '';
        const options = names.map(name => h('option', { value: name }, name));
        if (!choice) options.unshift(h('option', { value: '', disabled: '' }, 'Pick a kind'));
        select.replaceChildren(...options);
        select.value = choice || '';
        tk.sigs.giveKinds = sig;
    }
    $('tk-give-button').disabled = tk.busy.has('give') || !names.includes(select.value);
    TkFill($('tk-give-line'), 'give-line', JSON.stringify([tk.lines.give, tk.lineWarn.give]), () => [TkNote('give')]);
}
function TkGive() {
    if (tk.busy.has('give')) return;
    const login = TkTypedLogin($('tk-give-login').value);
    const kind = TkKindName($('tk-give-kind').value);
    const max = TkBound('ticketMaxPerGrant');
    const countText = str($('tk-give-count').value, 10).trim();
    const count = /^[0-9]{1,4}$/.test(countText) ? parseInt(countText, 10) : 0;
    if (!login) { TkLine('give', 'A Twitch name is 1 to 25 of the letters a to z, the digits and _.', true); TkRender(); return; }
    if (!kind || !TkGiftKinds().includes(kind)) { TkLine('give', 'Pick a kind.', true); TkRender(); return; }
    if (!(count >= 1 && count <= max)) { TkLine('give', `The prints are a whole number from 1 to ${max.toLocaleString('en-US')}.`, true); TkRender(); return; }
    TkLine('give', `Giving ${login} ${TkPrints(count)}\u2026`, false);
    const key = JSON.stringify([login, kind, count]);
    const gift = tk.gifts.get(key) || { key, login, kind, count, id: TkRandomId(), at: Date.now() };
    // The ledger keeps request ids for 48 hours. Never silently resubmit an expired id.
    if (Date.now() - gift.at >= 48 * 60 * 60 * 1000) {
        tk.gifts.delete(key);
        TkLine('give', 'The previous gift is too old to retry. Check History before giving a new gift.', true);
        TkRender();
        return;
    }
    if (sessionKey) tk.gifts.set(key, gift);
    TkSend('ticketGrant', { login, kind, count }, 'give', { gift, loginEdit: tk.loginEdit });
}

// Pages of 200: Previous, the page number and Next
function TkPager(part, page, pages, go) {
    if (pages <= 1) return null;
    // A click queued on an old page must not supersede a refresh or its result.
    const shown = tk[part];
    const prev = TkButton(part + '-prev', 'Previous', '', () => { if (tk[part] === shown) go(page - 1); });
    const next = TkButton(part + '-next', 'Next', '', () => { if (tk[part] === shown) go(page + 1); });
    prev.disabled = prev.disabled || page <= 0;
    next.disabled = next.disabled || page >= pages - 1;
    return h('div', { class: 'care-buttons tk-pager', 'data-tk-pager': part }, prev, h('span', { class: 'muted' }, ` Page ${page + 1} of ${pages} `), next);
}

// A read removes the pager, and Remove all is disabled until its token arrives.
// Keep focus on the stable list while waiting. If the user tabs away, the reply
// must not pull them back. Never transfer a row action to a different ticket.
function TkListFocus(list) {
    const active = document.activeElement;
    if (active === list) return tk.listFocus;
    if (!list.contains(active) || !active.dataset.tk) return '';
    const id = active.closest('[data-tk-ticket]')?.dataset.tkTicket;
    return (id ? `[data-tk-ticket="${id}"] ` : '') + `[data-tk="${active.dataset.tk}"]`;
}

function TkRestoreListFocus(list, fold, selector) {
    tk.listFocus = '';
    if (!selector || !fold.open || !TkCardOpen() || tk.status.stopped) return;
    const target = list.querySelector(selector);
    if (target && !target.disabled) {
        target.focus();
    } else if (tk.busy.has('list-refresh') || (target?.dataset.tk === 'remove-all' && tk.armedAt && tk.busy.has('remove'))) {
        tk.listFocus = selector;
        list.focus({ preventScroll: true });
    } else {
        fold.querySelector('summary').focus();
    }
}

function TkRenderList(dates, clock) {
    const l = tk.list;
    const armed = tk.armedAt + TK_ARM_MS > Date.now();
    const waiting = !armed && tk.retryTimer !== null;
    const changed = tk.changedAt + TK_CHANGED_MS > Date.now();
    const st = l && l.state;                              // history can carry a newer balance than this list
    const error = tk.readErrors.list;
    const future = dates.rows.size;
    // Keep the user's fold outside the page redraw. A refresh clears the previous
    // balance immediately, so its pending state is visible even with the fold shut.
    const fold = $('d7-open');
    const warning = error || (tk.lineWarn.list && tk.lines.list) || clock || (tk.state?.full && 'full') ||
        (tk.resolve?.more.length && 'uncertain') || '';
    if (warning && warning !== tk.listWarning && (!fold.open || tk.listAutoOpen) && !tk.status.stopped) {
        tk.listAutoOpen = 'warning';
        fold.open = true;
    } else if (tk.listAutoOpen === 'waiting' && !tk.busy.has('list-refresh')) {
        tk.listAutoOpen = '';
        fold.open = false;
    }
    // Keep can arrive before the status that makes this section visible again.
    tk.listWarning = tk.status.stopped ? '' : warning;
    const list = $('tk-list');
    let focus;
    TkFill(list, 'list', JSON.stringify([l, future, armed, waiting, changed, st && st.openPrints, error, tk.lines.list, tk.lineWarn.list, [...tk.busy]]), () => {
        focus = TkListFocus(list);
        const out = [];
        const total = l && (l.total === 1 ? '1 open ticket' : `${l.total.toLocaleString('en-US')} open tickets`);
        $('d7-count').textContent = l ? ' \u00b7 ' + total + (st ? `, ${TkPrints(st.openPrints)} unused` : '')
            : error ? ' \u00b7 Balances unavailable' : tk.busy.has('list-refresh') ? ' \u00b7 Asking Printer Bot\u2026' : '';
        const top = h('div', { class: 'care-buttons tk-list-actions' },
            l ? h('p', { class: 'care-text', 'data-tk-line': 'total' }, total +
                (st ? `, ${TkPrints(st.openPrints)} unused of at most ${st.maxOpen.toLocaleString('en-US')}.` : '.')) : null,
            TkButton('list-refresh', 'Refresh', 'Asks Printer Bot for the open tickets', () => {
                if (tk.list !== l || tk.busy.has('list-refresh')) return;
                TkLine('list', '', false); TkAskList();
            }));
        const token = tk.token;
        if (l && l.total > 0 && l.gen) {
            const label = armed ? `Remove all ${st ? TkPrints(st.openPrints) : 'open prints'}? Click again`
                : waiting ? 'Remove all (waiting to retry)' : changed ? 'The tickets changed. Nothing was removed' : 'Remove all';
            const remove = TkButton('remove-all', label, 'Removes every open ticket. It cannot be undone.', () => {
                if (tk.list === l && tk.token === token) TkRemoveAll(l.gen);
            });
            remove.classList.toggle('confirming', armed);
            if (waiting) remove.disabled = true;
            top.append(remove);
        }
        out.push(top);
        out.push(TkNote('list'));
        if (error) { out.push(h('p', { class: 'care-text warn', role: 'status' }, error)); return out; }
        if (!l) { out.push(h('p', { class: 'care-text muted' }, tk.busy.has('list-refresh') ? 'Asking Printer Bot\u2026' : 'Open this card or press Refresh to see the open tickets.')); return out; }
        if (l.items.length) out.push(h('ul', { class: 'tk-items', 'data-tk-list': 'open' }, ...l.items.map(x => h('li', { class: 'tk-item', 'data-tk-ticket': x.tk },
            h('span', { class: 'tk-who d7-viewer' }, ...TkNameParts(TkViewerLabel(x))),
            h('span', { class: 'd7-kind' }, ' ', ...TkNameParts(x.kind), ', '),
            h('span', { class: 'd7-left' }, `${x.left} of ${TkPrints(x.n)} left, `),
            h('span', { class: 'd7-giver' }, 'from ', h('span', { class: 'tk-who' }, ...TkNameParts(TkIssuerLabel(x)))),
            h('span', { class: 'muted d7-time' }, ' ' + TkAssignmentDate(x, dates) + ' '),
            TkButton('remove-one', 'Remove', 'Removes every print left on this ticket', () => { if (tk.list === l) TkRemove({ tk: x.tk }); }, { 'data-id': x.tk }),
            x.rid && l.gen ? TkButton('remove-viewer', 'Remove all of this viewer', 'Removes every open ticket of this viewer', () => { if (tk.list === l) TkRemove({ rid: x.rid }, l.gen); }, { 'data-id': x.rid }) : null,
            x.by && l.gen ? TkButton('remove-issuer', 'Remove all from this issuer', 'Removes every open ticket this issuer gave', () => { if (tk.list === l) TkRemove({ by: x.by }, l.gen); }, { 'data-id': x.by }) : null))));
        out.push(TkPager('list', l.page, l.pages, (p) => { tk.listPage = TkInt(p, 0, TK_LIST_PAGES); TkAskList(); }));
        return out;
    });
    if (focus !== undefined) TkRestoreListFocus(list, fold, focus);
}
function TkRemove(form, gen) {
    if (!tk.list || !TkUsable() || tk.status.stopped) return;
    const args = form.tk ? { tk: TkHex32(form.tk) } : form.rid ? { rid: TkId(form.rid) } : form.by ? { by: TkBy(form.by) } : null;
    if (!args || !Object.values(args)[0] || tk.busy.has('remove')) return;
    if (!args.tk) {
        if (!gen || !tk.list || tk.list.gen !== gen) return;
        args.gen = gen;
    }
    tk.armedAt = 0; tk.token = null;
    TkSend('ticketRemove', args, 'remove');
}
function TkRemoveAll(gen) {
    if (!TkUsable() || tk.status.stopped || !gen || !tk.list || tk.list.gen !== gen || tk.busy.has('remove')) return;
    const now = Date.now();
    if (tk.armedAt && now - tk.armedAt < TK_CONFIRM_MIN_MS) return;          // the rest of a double-click
    if (tk.armedAt + TK_ARM_MS > now) {                      // the second click: everything is removed, with the token the first message armed
        const t = tk.token;
        if (!t || t.gen !== gen) return;
        tk.armedAt = 0; tk.token = null;
        TkSend('ticketRemove', { all: true, confirm: t.token, gen }, 'remove', { all: true, gen });
    } else {                                                 // the first click: the button asks again, and the core arms its token
        if (tk.retryTimer !== null) return;
        tk.armedAt = now; tk.token = null; tk.changedAt = 0;
        TkSend('ticketRemove', { all: true, gen }, 'remove', { all: true, arm: true, gen });
        setTimeout(() => {
            if (tk.armedAt !== now) return;
            tk.armedAt = 0; tk.token = null;
            TkRender();
        }, TK_ARM_MS);
    }
    TkRender();
}

const TK_STATE_TEXT = { queued: 'in the print queue', finished: 'reported printed by the queue', unverified: 'accepted by the queue, delivery unverified. Check the printer.', discarded: 'discarded', interrupted: 'interrupted', pending: 'waiting for the print queue', back: 'given back' };
function TkHistoryText(x) {
    const who = TkViewerLabel(x);
    if (x.type === 'grant') return `${TkIssuerLabel(x)} gave ${who} ${TkPrints(x.n)} of ${x.kind}`;
    if (x.type === 'remove') return `${TkPrints(x.n)} of ${x.kind} removed from ${who}`;
    if (x.type === 'runout') return `${TkPrints(x.n)} of ${x.kind} of ${who} expired under an earlier version`;
    let state = TK_STATE_TEXT[x.state] || 'unknown';
    if (x.state === 'discarded' && x.sent) state += ' after it was sent to the printer';
    if (x.state === 'back') state += (x.newTicket ? ' as a new ticket' : '') + (x.backWhy === 'refused' ? ' (the print queue did not take it)' : '');
    return `${who} used a print of ${x.kind}: ${state}`;
}
function TkRenderHistory() {
    const hs = tk.history;
    $('tk-history-title').textContent = hs && hs.shorter ? 'History (30 days, or shorter when the file was full)' : 'History (30 days)';
    const error = tk.readErrors.history;
    TkFill($('tk-history'), 'history', JSON.stringify([hs, error, tk.lines.history, tk.lineWarn.history, [...tk.busy]]), () => {
        const out = [h('div', { class: 'care-buttons' }, TkButton('history-refresh', 'Refresh', 'Asks Printer Bot for the history', () => {
            if (tk.history !== hs || tk.busy.has('history-refresh')) return;
            TkLine('history', '', false); TkAskHistory();
        }))];
        out.push(TkNote('history'));
        if (error) { out.push(h('p', { class: 'care-text warn', role: 'status' }, error)); return out; }
        if (!hs) { out.push(h('p', { class: 'care-text muted' }, tk.busy.has('history-refresh') ? 'Asking Printer Bot\u2026' : 'Press Refresh to see the history.')); return out; }
        if (!hs.items.length) out.push(h('p', { class: 'care-text' }, 'Nothing in the last 30 days.'));
        else out.push(h('ul', { class: 'tk-items', 'data-tk-list': 'history' }, ...hs.items.map(x => {
            const li = h('li', { class: 'tk-item', 'data-tk-type': x.type, 'data-tk-state': x.state }, h('span', { class: 'muted' }, TkWhen(x.at) + ' '), TkHistoryText(x));
            // item 28: an unproven use gets the reason and never a Give back, even if an answer said giveBack (the core refuses it too)
            if (x.type === 'use' && x.why === 'unproven') li.append(h('span', { class: 'care-text warn tk-unproven', 'data-tk-line': 'unproven' }, ' Printer Bot cannot prove this print never printed, for example because an older version of Printer Bot tidied the print queue after the print was used, or because the print queue\'s file could not be written or read whole around the use. Check the printer. You can give the viewer a new ticket.'));
            if (x.type === 'use' && x.giveBack && x.rc && x.why !== 'unproven') {
                if (x.checkPrinter) li.append(h('span', { class: 'care-text warn tk-check' }, ' Check the printer first: it may have printed.'));
                li.append(' ', TkButton('give-back', 'Give back', 'Gives this print back to the viewer, once', () => {
                    if (tk.history === hs && TkUsable() && !tk.status.stopped && !tk.busy.has('give-back-' + x.rc)) TkSend('ticketGiveBack', { rc: x.rc }, 'give-back-' + x.rc);
                }, { 'data-id': x.rc }));
                if (tk.busy.has('give-back-' + x.rc)) li.lastChild.disabled = true;
            }
            return li;
        })));
        out.push(TkPager('history', hs.page, hs.pages, (p) => { tk.historyPage = TkInt(p, 0, TK_HISTORY_PAGES); TkAskHistory(); }));
        return out;
    });
}

function TkResolve(choice) {
    if (choice !== 'keep' && choice !== 'none') return;
    tk.resolve = null;
    TkLine('banner', choice === 'keep' ? 'Reading what is still whole\u2026' : 'Starting with no tickets\u2026', false);
    TkSend('ticketResolve', { choice }, 'resolve');
}
