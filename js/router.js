// ============================================================================
// Printer Bot router
//
// This page is the address that goes into OBS. It draws no dock of its own. It finds out which version of the Printer Bot action
// runs in Streamer.bot, picks the dock page that goes with that version, and shows it in one full-window frame.
// That way an update to the action never breaks a dock that was not updated with it.
//
// Steps on every load:
//   1. Fetch versions.json, the list of dock pages. It is fetched fresh every time.
//   2. Open one connection to Streamer.bot, ask for the action's status, read its version, and close the connection again.
//   3. Pick the newest dock page that is not newer than the action (see PickFrontend).
//   4. Show that page in a frame at   <page>?b=<build>   so a changed dock page is always a new address.
//
// Since router 2 the dock reports the backend version again when it changes (after a program update). That can swap the frame to the matching dock page.
// Router 6 (3.2.0) dropped the banner of routers 2 to 5 for an action that cannot update itself (one older than 2.4.0, which has no loader): the dock pages of
// versions before 3.0.0 are gone, and such an action gets the notice about a new import below, as every action older than core.import does.
//
// Since router 3 a version may end in a prerelease part (3.0.0-beta.1). The order is the one of semantic versioning, so a prerelease sits above
// every older release and below its own release. The rule "newest dock page that is not newer than the action" then needs nothing else:
// an action that is not a prerelease never gets the page of a prerelease, and a prerelease action gets the page made for it.
// versions.json names the newest dock page of a release as "latest", which is what an action that does not exist yet gets.
//
// Since router 4 the bar above the frame says that a release needs a NEW import in Streamer.bot. versions.json names the newest release
// and the newest prerelease that need one in "core.import". An action older than that version needs an import before it has everything the release brings, so the
// notice says that the Update button in the dock cannot replace what an import carries and that the settings stay. (Router build 4 said that the button cannot install it.
// That is true for an updater that is too old and false for a version that installs but lacks the triggers of the import, so build 5 says what holds for both.) A prerelease counts only for a person who switched on Try prerelease versions
// (the probe reads that setting from the same status). Hide keeps the notice away for that version only, and a later version shows it again. The notice has a
// link, How to import. It opens the guide in a new tab and changes nothing in this page: it does not swap the frame. Like every hint of "core", the block is
// unsigned and enables nothing.
//
// Router 7 adds the button Show import code to that notice. A press opens a panel in the bar that fetches the import of the notice from the top of
// this web host (import.txt for a release, import.prerelease.txt for the prerelease notice), shows it with its SHA-256 and has a Copy button.
// The SHA-256 is computed here over exactly the bytes that came, and the panel links the checksum file on GitHub to compare it with. The checksum
// files are not on the web host on purpose: a value from the same host would prove nothing. The import is fetched only on a press, never on load.
// The panel says what the hash covers (the owner's card on review F5.1.2): it shows that the code arrived whole, and a check that does not trust
// this web host is to download the import from GitHub (linked next to the checksum file) and compare.
//
// Rules this file follows:
//   - Everything from Streamer.bot and from versions.json is untrusted. A version must follow the rule in the VERSIONS section (at most 40 characters).
//     Page names must match a strict pattern, and anything else in the list is ignored.
//   - The only thing sent to Streamer.bot is the one status command the dock sends on every connect anyway.
//   - index.html has no inline script, style or handler, so the page can carry a strict CSP. Every element is made here or in index.html.
//     The one size this file sets is a CSS variable (the height of the bar), which the CSP allows because it goes through the style object.
//   - Browser storage may be blocked (OBS profiles, privacy modes), so every access is in try/catch with an in-memory fallback.
// ============================================================================

'use strict';

// The number of this router. A larger "router" number in versions.json makes this page reload itself once at ./?r=<number>,
// which is a new address, so an old cached index.html and router.js are replaced. The build tool keeps the two numbers in step.
const ROUTER_BUILD = 8;

const MANIFEST_TIMEOUT_MS = 8000;      // fetching versions.json
const CONNECT_TIMEOUT_MS = 3000;       // connecting to Streamer.bot, up to and including its greeting
const ACTIONS_TIMEOUT_MS = 4000;       // the list of actions
const STATUS_TIMEOUT_MS = 4000;        // the status broadcast after the status command
const CLOSE_TIMEOUT_MS = 1500;         // closing the probe connection
const RETRY_MS = 5000;                 // a failed versions.json is tried again by itself after this long
const REVEAL_MS = 8000;                // a frame that has its page but is still loading files is shown anyway after this long
const LOAD_LIMIT_MS = 20000;           // a frame that has no page of its own after this long is given up on (the host never answered)
const REVEAL_POLL_MS = 1000;           // how often a frame that still has no page is looked at again
const REMEMBER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;   // a remembered backend version older than this counts as unknown
const REMEMBER_FUTURE_MS = 60 * 1000;                  // a time stamp this far ahead of the clock cannot be trusted either

// Two separate limits on swapping the frame because a dock page reported another backend version.
//   MAX_SWITCHES is the loop guard. It counts the swaps that follow the FIRST report of a dock page that was just loaded (the router chose
//   from a remembered version, or two pages disagree about which one fits). Two per page load, as in router 1.
//   MAX_UPDATE_SWITCHES counts the swaps that follow a LATER report of a dock page that was already open. That happens when the version of the
//   action changes while the dock stays open: a program update or a rollback. Each of those needs a button press and a real change of version,
//   and the action allows only a few updates per hour, so a budget of 6 is safe.
//   A swap of the second kind loads a new page, and that page's own first report counts against MAX_SWITCHES. A loop of first reports ends
//   after 2 swaps and a loop of later reports after 6.
const MAX_SWITCHES = 2;
const MAX_UPDATE_SWITCHES = 6;
const MAX_MANIFEST_BYTES = 65536;
const MAX_FRONTENDS = 50;
const IMPORT_TIMEOUT_MS = 20000;                 // fetching the import code after a press of Show import code
const MAX_IMPORT_BYTES = 4 * 1024 * 1024;        // the import of 3.4.0-beta.2 is about 0.9 MB
// Where the checksum files of the imports are published on GitHub: the release files on master, the prerelease files on beta (UPDATING.md
// links the imports the same way). The panel links them and never fetches them.
const SUM_RELEASE = 'https://github.com/SassyTP/printer-bot/blob/master/import.sha256.txt';
const SUM_PRERELEASE = 'https://github.com/SassyTP/printer-bot/blob/beta/import.prerelease.sha256.txt';
// The import files themselves on GitHub, as UPDATING.md links them (review F5.1.2, the owner's card "Say what it covers"): a person who does not
// trust this web host downloads the import from there and compares. Linked only, never fetched.
const FILE_RELEASE = 'https://raw.githubusercontent.com/SassyTP/printer-bot/master/import.txt';
const FILE_PRERELEASE = 'https://raw.githubusercontent.com/SassyTP/printer-bot/beta/import.prerelease.txt';

const FRAME_NAME = 'printer-bot-dock';
const REMEMBER_KEY = 'pbBackendVersion';       // the last backend version seen (localStorage)
const REMEMBER_AT_KEY = 'pbBackendVersionAt';  // when it was seen, in milliseconds (localStorage)
const UPDATE_KEY = 'pbRouterUpdate';           // the router number a self-update was tried for (sessionStorage)
const NOTICE_KEY = 'pbImportNotice';           // the version the person hid the notice about a new import for (localStorage)

// Shown when no dock page can be put in the frame. A browser gives the router no way to tell a host that forbids framing
// from any other failed load, because it replaces the page with its own error page that this page may not read. So one text covers all causes.
const FRAME_FAILED = 'The dock page did not load. The web host may forbid framing it (X-Frame-Options or frame-ancestors). '
    + 'Dock pages are shown in a frame of the same site, so the host has to allow that.';
const DROPPED_PARAMS = new Set(['b', 't', 'r']);   // query parameters of this page that are not passed on to the dock

const $ = (id) => document.getElementById(id);
// Adds a listener to the element with this id. A page that is missing the element is skipped. A browser or a web host that still serves an
// index.html from before the banner existed runs this script too, and that page has no banner buttons.
const on = (id, event, fn) => { const el = $(id); if (el) el.addEventListener(event, fn); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => { const s = v == null ? '' : String(v); return s.length > max ? s.slice(0, max) : s; };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const messageOf = (err) => str(err && err.message ? err.message : err, 120);

// Where versions.json and the dock pages live: the folder of this page
const BASE = new URL('./', location.href);


/////////////
// STORAGE //
/////////////

function MakeStore(area) {
    const memory = new Map();
    return {
        get(key) {
            if (memory.has(key)) return memory.get(key);
            try { return area().getItem(key); } catch (e) { return null; }
        },
        set(key, value) {
            value = String(value);
            try { area().setItem(key, value); memory.delete(key); } catch (e) { memory.set(key, value); }
        },
        remove(key) {
            memory.delete(key);
            try { area().removeItem(key); } catch (e) { }
        },
    };
}
const local = MakeStore(() => window.localStorage);
const session = MakeStore(() => window.sessionStorage);

// The backend version the router saw last, with the time it saw it. The time matters because the action can change while Streamer.bot cannot be reached.
// A remembered version would otherwise stay in force for as long as the probe keeps failing (a password that is not stored, Streamer.bot started after OBS).
function RememberVersion(version) {
    local.set(REMEMBER_KEY, version);
    local.set(REMEMBER_AT_KEY, String(Date.now()));
}

function ForgetVersion() {
    local.remove(REMEMBER_KEY);
    local.remove(REMEMBER_AT_KEY);
}

// Returns { version, expired }. version is the remembered version, or null when there is none or it is too old to trust.
// expired is the old version in that last case, so the log line can name it. A version with no readable time stamp (storage from before
// the stamp existed) counts as fresh. Past the age limit it counts as unknown, so the latest dock page shows, reads the real version
// from the action and the router swaps down when the action really is older. A stamp ahead of the clock means the clock moved, so it counts as old too.
function ReadRemembered() {
    const version = local.get(REMEMBER_KEY);
    if (version === null) return { version: null, expired: null };
    const at = local.get(REMEMBER_AT_KEY);
    if (at === null || !/^\d{1,16}$/.test(at)) return { version, expired: null };
    const age = Date.now() - Number(at);
    if (age > REMEMBER_MAX_AGE_MS || age < -REMEMBER_FUTURE_MS) return { version: null, expired: version };
    return { version, expired: null };
}


//////////////
// VERSIONS //
//////////////

// The syntax and the order of a version. The rule is written at the top of tools/build/Versions.cs, and the cases in tools/build/version-cases.json
// are run against this file, the build tool, the loader, the dock page and the hosting kit.
//   syntax   1 to 4 numbers separated by dots (a number is 0 or 1 to 6 digits without a leading zero), then optionally a dash and 1 to 4 identifiers
//            separated by dots (an identifier is 1 to 16 of 0-9 A-Z a-z, and one of digits only has no leading zero). At most 40 characters in all.
//   order    the numbers first (a missing one is 0). With equal numbers a release is above its prereleases. Prereleases compare identifier by identifier:
//            digits compare as numbers and are below text, text compares character by character, and the longer list wins when the shorter is its start.
// ParseVersion("3.0.0-beta.1") gives { numbers: [3, 0, 0, 0], pre: ['beta', '1'] }. A text that breaks the rule gives null.
const MAX_VERSION_LENGTH = 40;
const NUMBERS_RX = /^(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5})){0,3}$/;
const IDENTIFIER_RX = /^[0-9A-Za-z]{1,16}$/;
const DIGITS_RX = /^[0-9]+$/;
function ParseVersion(v) {
    if (typeof v !== 'string' || v.length === 0 || v.length > MAX_VERSION_LENGTH) return null;
    const dash = v.indexOf('-');
    const head = dash < 0 ? v : v.slice(0, dash);
    if (!NUMBERS_RX.test(head)) return null;
    const pre = dash < 0 ? [] : v.slice(dash + 1).split('.');
    if (pre.length > 4) return null;
    for (const id of pre) {
        if (!IDENTIFIER_RX.test(id)) return null;
        if (id.length > 1 && id[0] === '0' && DIGITS_RX.test(id)) return null;
    }
    const numbers = head.split('.').map(Number);
    while (numbers.length < 4) numbers.push(0);
    return { numbers, pre };
}

function IsPrerelease(v) {
    const p = ParseVersion(v);
    return !!p && p.pre.length > 0;
}

function CompareIdentifier(x, y) {
    const nx = DIGITS_RX.test(x), ny = DIGITS_RX.test(y);
    if (nx && ny) return x.length !== y.length ? (x.length < y.length ? -1 : 1) : (x < y ? -1 : x > y ? 1 : 0);      // no leading zeros, so the longer one is larger
    if (nx) return -1;
    if (ny) return 1;
    return x < y ? -1 : x > y ? 1 : 0;                      // the identifiers are ASCII, so the order of the code units is the ordinal order
}

// -1, 0 or 1. Both arguments come from ParseVersion.
function CompareVersions(a, b) {
    for (let i = 0; i < 4; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] < b.numbers[i] ? -1 : 1;
    if (a.pre.length === 0 || b.pre.length === 0) return a.pre.length === b.pre.length ? 0 : (a.pre.length === 0 ? 1 : -1);
    const n = Math.min(a.pre.length, b.pre.length);
    for (let i = 0; i < n; i++) {
        const c = CompareIdentifier(a.pre[i], b.pre[i]);
        if (c !== 0) return c;
    }
    return a.pre.length === b.pre.length ? 0 : (a.pre.length < b.pre.length ? -1 : 1);
}

// The same for two version texts. Null when one of them is no version.
function CompareVersionTexts(x, y) {
    const a = ParseVersion(x), b = ParseVersion(y);
    return a && b ? CompareVersions(a, b) : null;
}


//////////////
// MANIFEST //
//////////////

const PAGE_RX = /^[A-Za-z0-9._/-]+\.html$/;
const BUILD_RX = /^[0-9a-f]{12}$/;
const ACTION_RX = /^[0-9A-Za-z-]{8,64}$/;

function ValidPage(page) {
    return typeof page === 'string' && page.length <= 200 && PAGE_RX.test(page)
        && !page.includes('..') && !page.includes('//') && !page.startsWith('/');
}

// The "core" block of versions.json: a hint about program updates. selfUpdateSince is the first Printer Bot version that can update itself,
// latest is the newest published release and prerelease is the newest published prerelease. import names the newest release and the newest
// prerelease that need a NEW import in Streamer.bot ({ release, prerelease }). The block needs a selfUpdateSince that reads as a version,
// otherwise it is left out. Every other version text that does not read as a version becomes '', and an import that is no plain object
// (a text, a number, a list, null) gives two of them. Nothing is trimmed or repaired and unknown members are ignored. The hint is unsigned,
// so the router uses it for the notice only and it never enables anything. (Router 6 reads selfUpdateSince for no other purpose; the build still writes it,
// as routers up to 5 that have not reloaded yet need it.)
function NormalizeCore(raw) {
    if (!isObj(raw) || typeof raw.selfUpdateSince !== 'string' || !ParseVersion(raw.selfUpdateSince)) return null;
    const version = (v) => ParseVersion(v) ? v : '';
    const need = isObj(raw.import) ? raw.import : {};
    return {
        selfUpdateSince: raw.selfUpdateSince,
        latest: version(raw.latest),
        prerelease: version(raw.prerelease),
        import: { release: version(need.release), prerelease: version(need.prerelease) },
    };
}

// Reduces the content of versions.json to what the router uses, or null when it has no list of dock pages at all.
// Entries that break a rule are left out. The frontends come back oldest first. Giving the result to this function again changes nothing.
function NormalizeManifest(raw) {
    if (!isObj(raw) || !Array.isArray(raw.frontends)) return null;
    const frontends = [];
    for (const e of raw.frontends.slice(0, MAX_FRONTENDS)) {
        if (!isObj(e)) continue;
        const parsed = ParseVersion(e.version);
        if (!parsed || !ValidPage(e.page) || typeof e.build !== 'string' || !BUILD_RX.test(e.build)) continue;
        if (frontends.some(f => CompareVersions(ParseVersion(f.version), parsed) === 0)) continue;       // the first entry for a version wins
        frontends.push({ version: e.version, page: e.page, build: e.build });
    }
    frontends.sort((a, b) => CompareVersions(ParseVersion(a.version), ParseVersion(b.version)));
    return {
        router: Number.isInteger(raw.router) && raw.router >= 0 ? raw.router : 0,
        actionId: typeof raw.actionId === 'string' && ACTION_RX.test(raw.actionId) ? raw.actionId : '',
        latest: typeof raw.latest === 'string' && ParseVersion(raw.latest) ? raw.latest : '',
        core: NormalizeCore(raw.core),
        frontends,
    };
}

// Does an action of this version need a NEW import before it can run the newest release (or prerelease) that versions.json names?
// core.import holds the newest release R and the newest prerelease P that need one: an action below R needs an import before it can run any release at or above R.
//   release notice     R and core.latest exist, the action is below R and core.latest is at or above R. It names core.latest.
//   prerelease notice  prereleaseOptIn is exactly true, P and core.prerelease exist, the action is below P, core.prerelease is at or above P and
//                      above core.latest (or there is no core.latest). It names core.prerelease and wins over the release notice.
// A manifest without a valid core block, an action version that does not read as one and every version text that does not read give null.
// Returns { target, prerelease } (the version text the notice names, and whether it comes from the prerelease train) or null.
function NeedsImportNotice(manifest, backendVersion, prereleaseOptIn) {
    const m = NormalizeManifest(manifest);
    const have = ParseVersion(backendVersion);
    if (!m || !m.core || !have) return null;
    const latest = ParseVersion(m.core.latest), pre = ParseVersion(m.core.prerelease);
    const needRelease = ParseVersion(m.core.import.release), needPre = ParseVersion(m.core.import.prerelease);
    if (prereleaseOptIn === true && needPre && pre && CompareVersions(have, needPre) < 0 && CompareVersions(pre, needPre) >= 0 && (!latest || CompareVersions(pre, latest) > 0))
        return { target: m.core.prerelease, prerelease: true };
    if (needRelease && latest && CompareVersions(have, needRelease) < 0 && CompareVersions(latest, needRelease) >= 0)
        return { target: m.core.latest, prerelease: false };
    return null;
}

// Which dock page serves which action:
//   - The newest dock page whose version is not above the backend version.
//   - A backend version that is missing, unreadable or below every dock page gets the oldest dock page (the floor).
//   - null or undefined means nothing is known about the action (not imported yet, no Streamer.bot yet). That gets "latest", the newest page of a release.
//     A manifest without a usable "latest" falls back to the newest page of a release, and when it lists prerelease pages only, to its last page.
// Returns one of the manifest's frontends ({ version, page, build }), or null when the manifest has none that is usable.
function PickFrontend(manifest, backendVersion) {
    const m = NormalizeManifest(manifest);
    if (!m || m.frontends.length === 0) return null;
    const list = m.frontends;
    if (backendVersion === null || backendVersion === undefined) {
        const latest = ParseVersion(m.latest);
        const named = latest && list.find(f => CompareVersions(ParseVersion(f.version), latest) === 0);
        if (named) return named;
        for (let i = list.length - 1; i >= 0; i--) if (!IsPrerelease(list[i].version)) return list[i];
        return list[list.length - 1];
    }
    const want = ParseVersion(backendVersion);
    if (!want) return list[0];
    let best = list[0];
    for (const f of list) if (CompareVersions(ParseVersion(f.version), want) <= 0) best = f;
    return best;
}

// Reads the body of a fetch answer, but never more than max bytes of it. The bytes are counted as they come, after the browser has unpacked them,
// and the read stops at the first byte past max: the rest is cancelled and never held. So an answer with no Content-Length, one whose
// Content-Length counts only the packed bytes (gzip), or one that never ends cannot fill the memory of the OBS browser (review F5.2.1).
// A read that never ends otherwise is ended by the caller's timeout, which aborts the fetch and so this read.
// Returns a Uint8Array with the whole body, or null when the body is larger than max. Throws when the body cannot be read.
async function ReadCapped(res, max) {
    if (!res.body) return new Uint8Array(0);
    const reader = res.body.getReader();
    const parts = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!(value instanceof Uint8Array)) throw new Error('the body is not bytes');
            total += value.length;
            if (total > max) return null;
            parts.push(value);
        }
    }
    finally { reader.cancel().catch(() => {}); }
    const all = new Uint8Array(total);
    let at = 0;
    for (const part of parts) { all.set(part, at); at += part.length; }
    return all;
}

// Returns { manifest, router }. manifest is null when the file has no list of dock pages. router is the router number the file asks for (0 when it names none).
// The number is read apart from the list, so a router that cannot read a newer file format can still update itself.
async function LoadManifest() {
    const url = new URL('versions.json', BASE);
    url.searchParams.set('t', String(Date.now()));
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), MANIFEST_TIMEOUT_MS);
    try {
        let res;
        try { res = await fetch(url.href, { cache: 'no-store', credentials: 'omit', signal: abort.signal }); }
        catch (e) { throw new Error(abort.signal.aborted ? 'it took too long' : 'the request failed'); }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        let bytes;
        try { bytes = await ReadCapped(res, MAX_MANIFEST_BYTES); } catch (e) { throw new Error('it could not be read'); }
        if (bytes === null) throw new Error('it is far larger than a real one');
        const text = new TextDecoder('utf-8').decode(bytes);
        let raw;
        try { raw = JSON.parse(text); } catch (e) { throw new Error('it is not valid JSON'); }
        return { manifest: NormalizeManifest(raw), router: isObj(raw) && Number.isInteger(raw.router) && raw.router >= 0 ? raw.router : 0 };
    }
    finally { clearTimeout(timer); }
}

// A versions.json with a higher router number than this file means this router is old (an old cached copy).
// It reloads once at a new address. The attempt is also written into the address (?r=) and into sessionStorage, so it can never loop.
// Returns true when the page is on its way elsewhere.
function MaybeSelfUpdate(routerNumber) {
    if (!(routerNumber > ROUTER_BUILD)) return false;
    const want = String(routerNumber);
    const own = new URLSearchParams(location.search);
    if (own.get('r') === want || session.get(UPDATE_KEY) === want) {
        console.info(`[Printer Bot router] versions.json asks for router ${want} and this is router ${ROUTER_BUILD}. A reload was already tried, so it stays on this one.`);
        return false;
    }
    session.set(UPDATE_KEY, want);
    const next = new URL('./', location.href);
    for (const [key, value] of own) if (!DROPPED_PARAMS.has(key)) next.searchParams.append(key, value);
    next.searchParams.set('r', want);
    console.info(`[Printer Bot router] Router ${ROUTER_BUILD} is older than router ${want}. Reloading once at ${next.pathname}${next.search}`);
    location.replace(next.href);
    return true;
}


///////////////////////
// ASKING STREAMER.BOT //
///////////////////////

const HOST_RX = /^[A-Za-z0-9._\-\[\]:]{1,253}$/;

// The connection the dock last used. Bad values fall back to the defaults, so a damaged setting cannot build a strange address.
function ReadConnection() {
    let host = str(local.get('sbServerAddress'), 253).trim();
    if (!HOST_RX.test(host)) host = '127.0.0.1';
    let port = str(local.get('sbServerPort'), 5).trim();
    const n = Number(port);
    if (!/^\d{1,5}$/.test(port) || n < 1 || n > 65535) port = '8080';
    return { host, port, password: str(local.get('sbServerPassword'), 200) };
}

// One connection, one status command, then it closes. The answer is one of
//   { kind: 'version', version, prereleaseUpdates }   the status arrived (version is '' when the status has none).
//                                           prereleaseUpdates is true when the status says settings.prereleaseUpdates is the JSON value true (the person's switch Try prerelease versions).
//   { kind: 'no-action' }                   Streamer.bot answered and the Printer Bot action is not in its list
//   { kind: 'failed', why }                 no connection, wrong password, no answer in time
function ProbeBackend(actionId) {
    return new Promise((resolve) => {
        if (!actionId) { resolve({ kind: 'failed', why: 'versions.json names no action' }); return; }
        if (typeof StreamerbotClient !== 'function') { resolve({ kind: 'failed', why: 'the Streamer.bot client did not load' }); return; }
        let client = null, settled = false, timer = null, waitingForStatus = false;

        const finish = async (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (client) {
                try { await Promise.race([client.disconnect(), sleep(CLOSE_TIMEOUT_MS)]); } catch (e) { }
            }
            resolve(result);
        };
        const fail = (why) => finish({ kind: 'failed', why: str(why, 120) });
        const wait = (ms, why) => { clearTimeout(timer); timer = setTimeout(() => fail(why), ms); };

        const onStatus = (response) => {
            const data = response && response.data;
            if (!isObj(data)) return;
            if (!waitingForStatus || data.pb !== 'status') return;
            finish({
                kind: 'version', version: typeof data.version === 'string' ? str(data.version, 40) : '',
                prereleaseUpdates: isObj(data.settings) && data.settings.prereleaseUpdates === true,
            });
        };

        const ask = async () => {
            if (settled) return;
            await client.on('General.Custom', onStatus);                   // the subscription is in place before the command goes out
            if (settled) return;
            wait(ACTIONS_TIMEOUT_MS, 'the list of actions did not arrive');
            const list = await client.getActions();
            if (settled) return;
            const found = isObj(list) && Array.isArray(list.actions) && list.actions.some(a => isObj(a) && a.id === actionId);
            if (!found) { finish({ kind: 'no-action' }); return; }
            wait(STATUS_TIMEOUT_MS, 'the action sent no status');
            waitingForStatus = true;
            await client.doAction({ id: actionId }, { pbCommand: 'status' });
        };

        try {
            const conn = ReadConnection();
            client = new StreamerbotClient({
                host: conn.host, port: conn.port, password: conn.password,
                immediate: false, autoReconnect: false, logLevel: 'none',
                onConnect: () => { ask().catch(err => fail(messageOf(err))); },
                onError: (err) => fail(messageOf(err)),
                onDisconnect: () => fail('the connection closed'),
            });
            wait(CONNECT_TIMEOUT_MS, 'Streamer.bot did not answer in time');
            client.connect(CONNECT_TIMEOUT_MS).catch(err => fail(messageOf(err)));
        } catch (err) { fail(messageOf(err)); }
    });
}


/////////////////
// IMPORT CODE //
/////////////////

// The import file a notice is about, and the checksum file published for it. The prerelease notice (which NeedsImportNotice gives only to a
// person who switched on Try prerelease versions) gets the prerelease import, every other notice the import of the release. null for no notice.
function ImportFileFor(notice) {
    if (!isObj(notice)) return null;
    return notice.prerelease === true
        ? { file: 'import.prerelease.txt', sum: 'import.prerelease.sha256.txt', sumUrl: SUM_PRERELEASE, fileUrl: FILE_PRERELEASE }
        : { file: 'import.txt', sum: 'import.sha256.txt', sumUrl: SUM_RELEASE, fileUrl: FILE_RELEASE };
}

// SHA-256 in plain JavaScript, the same function as in the dock pages: crypto.subtle only exists on https and localhost pages, and a dock may be
// served over plain http. Takes a Uint8Array and returns 64 lower-case hex digits.
const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

function Sha256Hex(bytes) {
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const len = bytes.length;
    const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
    padded.set(bytes);
    padded[len] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(padded.length - 8, Math.floor(len / 0x20000000), false);              // the length in bits, as 64 bits
    view.setUint32(padded.length - 4, (len % 0x20000000) * 8, false);
    const w = new Uint32Array(64);
    for (let off = 0; off < padded.length; off += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
        for (let i = 16; i < 64; i++) {
            const a = w[i - 15], b = w[i - 2];
            const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
            const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;                                       // a Uint32Array wraps at 32 bits
        }
        let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
        for (let i = 0; i < 64; i++) {
            const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
            const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) | 0;
            const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
            const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
            hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
        }
        H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += hh;
    }
    return Array.from(H, x => x.toString(16).padStart(8, '0')).join('');
}

// The text of an import file, or why it is not one. An import is printable ASCII (one line of base64 today). A line feed and a tab are let through,
// a carriage return and every other byte are not, so the text shown, the text copied and the bytes hashed are always the same characters.
// Takes a Uint8Array and returns { text } or { error }.
function ImportText(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) return { error: 'the file is empty' };
    if (bytes.length > MAX_IMPORT_BYTES) return { error: 'it is far larger than a real import' };
    const parts = [];
    for (let i = 0; i < bytes.length; i += 8192) {
        const part = bytes.subarray(i, i + 8192);
        for (let k = 0; k < part.length; k++) {
            const c = part[k];
            if ((c < 0x20 || c > 0x7e) && c !== 0x0a && c !== 0x09) return { error: 'it is not an import (it holds a character no import has)' };
        }
        parts.push(String.fromCharCode.apply(null, part));
    }
    const text = parts.join('');
    if (text.trim() === '') return { error: 'the file is empty' };
    return { text };
}

// Fetches one import file from the folder of this page. Returns { text, sha256 }, the SHA-256 being the one of the bytes that came. Throws an Error
// whose message says why, for the panel to show.
async function LoadImportCode(file) {
    const url = new URL(file, BASE);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), IMPORT_TIMEOUT_MS);
    try {
        let res;
        try { res = await fetch(url.href, { cache: 'no-store', credentials: 'omit', signal: abort.signal }); }
        catch (e) { throw new Error(abort.signal.aborted ? 'it took too long' : 'the request failed'); }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const declared = Number(res.headers.get('content-length'));
        if (declared > MAX_IMPORT_BYTES) throw new Error('it is far larger than a real import');
        let bytes;
        try { bytes = await ReadCapped(res, MAX_IMPORT_BYTES); }
        catch (e) { throw new Error(abort.signal.aborted ? 'it took too long' : 'it could not be read'); }
        if (bytes === null) throw new Error('it is far larger than a real import');
        const got = ImportText(bytes);
        if (got.error) throw new Error(got.error);
        return { text: got.text, sha256: Sha256Hex(bytes) };
    }
    finally { clearTimeout(timer); }
}


/////////////
// SCREEN  //
/////////////

let current = null;              // { entry, frame, startedAt, reported, fallback } while a dock page is shown or loading. reported is the version its last message named.
let currentManifest = null;
let runId = 0, retryTimer = null, revealTimer = null, titleObserver = null;
let switches = 0, updateSwitches = 0;
const frameFailures = new Map(); // One fresh attempt after a live report confirms the page. A second failure leaves the working fallback alone.
let backendVersion = null;       // the version of the action when the router knows it from a live answer (the probe or a dock message), else null
let backendPrerelease = false;   // did the status of the probe say that the person switched on Try prerelease versions? A dock message does not change it
let noticeTarget = '';           // the version the notice about a new import on screen is about ('' when that notice is not on screen)
let noticeImport = null;         // ImportFileFor of the notice on screen (null when that notice is not on screen)
let codeRun = 0;                 // counts the openings and closings of the import panel, so the answer of an older fetch is dropped
let codeFile = '';               // the import file the open panel is about ('' when the panel is closed)
let codeText = '';               // the import text the panel shows and Copy copies ('' until it has come)

function SetView(kind, text, showRetry) {
    $('router-view').hidden = false;
    $('router-view').className = kind;
    $('router-text').textContent = text;
    $('retry-button').hidden = !showRetry;
}


///////////
// BANNER //
///////////

// The banner is a bar above the frame. It has no fixed height (the text wraps in a narrow OBS dock), so the frame and the loading screen
// are moved down by the measured height through one CSS variable. router.css reads it.
function ApplyBannerOffset() {
    const bar = $('router-banner');
    if (!bar) return;                                    // an index.html from before router 2 has no banner
    document.documentElement.style.setProperty('--banner-height', (bar.hidden ? 0 : bar.offsetHeight) + 'px');
}

// Has the person hidden the notice about a new import for exactly this version? Another version shows it again.
function NoticeDismissed(target) {
    return CompareVersionTexts(local.get(NOTICE_KEY), target) === 0;
}

// Shows or hides the bar for what the router knows now: the notice about a new import. It is called after the probe, after a dock message and after Hide.
function RefreshBanner() {
    if (!$('router-banner') || !$('router-banner-text')) { noticeTarget = ''; return; }       // an index.html from before router 2 has no bar
    const live = !!current && backendVersion !== null;
    const notice = live ? NeedsImportNotice(currentManifest, backendVersion, backendPrerelease) : null;
    const showNotice = !!notice && !NoticeDismissed(notice.target);
    noticeTarget = showNotice ? notice.target : '';
    noticeImport = showNotice ? ImportFileFor(notice) : null;
    // An open import panel stays only while the notice it belongs to asks for the same import file
    if (codeFile && (!noticeImport || noticeImport.file !== codeFile)) CloseImportCode();
    if (showNotice) {
        $('router-banner-text').textContent = `Printer Bot ${notice.target}${notice.prerelease ? ' (prerelease)' : ''} needs a new import in Streamer.bot. `
            + `The Update button in the dock cannot replace what an import carries (the triggers, the action and the updater), so import once. Your settings stay. Your Printer Bot is ${str(backendVersion, 40)}.`;
    }
    // The notice has the link How to import. Show how, the button of the banner that router 6 dropped, is in no index.html of router 6; an older one never shows it.
    const how = $('banner-show-button'), guide = $('banner-import-link'), code = $('banner-code-button');
    if (how) how.hidden = true;
    if (guide) guide.hidden = !showNotice;
    // Router 7: Show import code. An index.html of router 6 or older has no such button and no panel, and the notice there works as before.
    if (code) code.hidden = !showNotice || !$('import-panel');
    $('router-banner').hidden = !showNotice;
    ApplyBannerOffset();
}

// The elements of the import panel (index.html of router 7). Returns null when the page has not all of them (an older index.html).
function CodeElements() {
    const e = {
        panel: $('import-panel'), button: $('banner-code-button'), status: $('import-status'), compare: $('import-compare'),
        compareFile: $('import-compare-file'), fileLink: $('import-file-link'), sumLink: $('import-sum-link'), area: $('import-code'), copyRow: $('import-copy-row'), copy: $('import-copy-button'), copied: $('import-copied'),
    };
    return Object.values(e).every(Boolean) ? e : null;
}

// Closes the import panel and forgets its text. A fetch still under way finds codeRun moved on and drops its answer.
function CloseImportCode() {
    codeRun++;
    codeFile = '';
    codeText = '';
    const e = CodeElements();
    if (!e) return;
    e.panel.hidden = true;
    e.area.value = '';
    e.copied.textContent = '';
    e.button.textContent = 'Show import code';
    e.button.setAttribute('aria-expanded', 'false');
}

// Show import code: opens the panel and fetches the import of the notice on screen. A second press closes the panel.
// The text goes into the page through textContent and the value of a read-only textarea only.
async function ToggleImportCode() {
    const e = CodeElements();
    if (!e) return;
    if (codeFile) { CloseImportCode(); ApplyBannerOffset(); return; }
    const which = noticeImport;
    if (!which) return;
    const run = ++codeRun;
    codeFile = which.file;
    codeText = '';
    e.button.textContent = 'Close import code';
    e.button.setAttribute('aria-expanded', 'true');
    e.status.textContent = `Loading ${which.file}...`;
    e.compare.hidden = true;
    e.area.hidden = true;
    e.area.value = '';
    e.copyRow.hidden = true;
    e.copied.textContent = '';
    e.panel.hidden = false;
    ApplyBannerOffset();
    let got;
    try { got = await LoadImportCode(which.file); }
    catch (err) {
        if (run !== codeRun) return;
        e.status.textContent = `Could not load ${which.file} (${messageOf(err)}). How to import shows where else to get the import.`;
        ApplyBannerOffset();
        return;
    }
    if (run !== codeRun) return;
    codeText = got.text;
    e.status.textContent = `SHA-256 of ${which.file}: ${got.sha256}`;
    e.compareFile.textContent = which.file;
    e.fileLink.href = which.fileUrl;
    e.fileLink.textContent = which.file;
    e.sumLink.href = which.sumUrl;
    e.sumLink.textContent = which.sum;
    e.compare.hidden = false;
    e.area.value = got.text;
    e.area.hidden = false;
    e.copyRow.hidden = false;
    ApplyBannerOffset();
}

// Copy: the clipboard of a secure page (https, localhost), else the selected text of the read-only box and the copy command of the browser.
// When neither works the text stays selected for Ctrl+C. Nothing but the import text of the panel is ever put on the clipboard.
async function CopyImportCode() {
    const e = CodeElements();
    if (!e || !codeFile || !codeText) return;
    const run = codeRun, text = codeText;
    let copied = false;
    try {
        if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            copied = true;
        }
    } catch (err) { console.warn('[Printer Bot router] The clipboard refused the import code:', messageOf(err)); }
    if (run !== codeRun) return;
    if (!copied && e.area.value === text) {
        e.area.focus();
        e.area.select();
        try { copied = document.execCommand('copy') === true; } catch (err) { }
    }
    e.copied.textContent = copied
        ? 'Copied. Now import it in Streamer.bot.'
        : 'Your browser would not copy it. The code is selected: press Ctrl+C, then paste it into Streamer.bot Import.';
    ApplyBannerOffset();
}

// Hide: the notice about a new import stays away for its version only. With storage blocked it stays away until this page is loaded again.
function HideBanner() {
    if (noticeTarget) local.set(NOTICE_KEY, noticeTarget);
    RefreshBanner();
}

function RemoveFrame() {
    clearTimeout(revealTimer);
    if (titleObserver) { titleObserver.disconnect(); titleObserver = null; }
    if (current && current.frame) current.frame.remove();
    current = null;
}

function Fail(text, autoRetry) {
    RemoveFrame();
    RefreshBanner();
    SetView('error', autoRetry ? `${text} Trying again in a few seconds.` : text, true);
    document.title = 'Printer Bot';
    if (autoRetry) retryTimer = setTimeout(() => Start(true), RETRY_MS);
}

// The address of a dock page: the page, its build as ?b=, and every query parameter of this page except b, t and r
// (so ?config=other.json still reaches the dock). Returns '' for an address outside this folder.
function FrameAddress(entry) {
    const url = new URL(entry.page, BASE);
    if (url.origin !== location.origin || !url.pathname.startsWith(BASE.pathname)) return '';
    url.search = '';
    url.searchParams.set('b', entry.build);
    if (frameFailures.has(entry.page)) url.searchParams.set('t', String(Date.now())); // avoid a cached error page on retry
    for (const [key, value] of new URLSearchParams(location.search)) if (!DROPPED_PARAMS.has(key)) url.searchParams.append(key, value);
    return url.href;
}

function ShowFrame(entry, why, fallback = false) {
    RemoveFrame();
    const src = FrameAddress(entry);
    if (!src) { Fail('The dock page address is not valid.', false); return; }
    console.info(`[Printer Bot router] Showing ${entry.page} (${why})`);
    SetView('loading', 'Opening the dock…', false);
    const frame = document.createElement('iframe');
    frame.id = 'dock-frame';
    frame.name = FRAME_NAME;
    frame.title = 'Printer Bot';
    frame.className = 'dock-frame';
    frame.addEventListener('load', () => OnFrameLoad(frame, entry));
    frame.src = src;
    current = { entry, frame, startedAt: Date.now(), reported: null, fallback };
    document.body.append(frame);
    revealTimer = setTimeout(() => CheckSlowFrame(frame), REVEAL_MS);
}

function Reveal(frame) {
    if (!current || current.frame !== frame) return;
    clearTimeout(revealTimer);
    frame.classList.add('ready');
    $('router-view').hidden = true;
}

// Does the frame hold a page of its own? Until the host answers, a frame holds the empty page (about:blank) that every frame starts with.
// A page that the browser refused to show (a host that forbids framing, a failed load) is an error page of another origin that cannot be read.
function FrameHasPage(frame) {
    try {
        const doc = frame.contentDocument;
        return !!doc && doc.URL !== 'about:blank';
    } catch (e) { return false; }
}

// The load event of a frame comes after its last file. A dock page that has arrived but waits for a slow file is shown after REVEAL_MS anyway.
// A frame that has no page yet keeps the loading text and is looked at again every second until LOAD_LIMIT_MS.
function CheckSlowFrame(frame) {
    if (!current || current.frame !== frame) return;
    if (FrameHasPage(frame)) { Reveal(frame); return; }
    if (Date.now() - current.startedAt >= LOAD_LIMIT_MS) { FrameFailed(current.entry); return; }
    revealTimer = setTimeout(() => CheckSlowFrame(frame), REVEAL_POLL_MS);
}

// Router 8: try one older page, as close as possible to the selected version. A release stays on the release train.
// A broken fallback ends at Retry instead of walking the whole manifest. The manifest is normalized oldest first.
function FrameFailed(entry) {
    frameFailures.set(entry.page, (frameFailures.get(entry.page) || 0) + 1);
    if (!current.fallback && currentManifest) {
        const pages = currentManifest.frontends;
        for (let i = pages.length - 1; i >= 0; i--) {
            const older = pages[i];
            if (CompareVersionTexts(older.version, entry.version) >= 0 || frameFailures.has(older.page)) continue;
            if (!IsPrerelease(entry.version) && IsPrerelease(older.version)) continue;
            console.warn(`[Printer Bot router] ${entry.page} is not a dock page. Trying ${older.page} instead. A web host that forbids framing (X-Frame-Options or frame-ancestors) causes this too.`);
            ShowFrame(older, 'the selected page could not be loaded', true);
            return;
        }
    }
    Fail(FRAME_FAILED, false);
}

// A page that loaded but has no element with the id dock-wrapper is not a dock (a 404 page, a broken folder).
function OnFrameLoad(frame, entry) {
    if (!current || current.frame !== frame) return;
    let doc = null;
    try { doc = frame.contentDocument; } catch (e) { }
    if (doc && doc.URL === 'about:blank') return;
    if (!doc || !doc.getElementById('dock-wrapper')) { FrameFailed(entry); return; }
    frameFailures.delete(entry.page);
    Reveal(frame);
    FollowTitle(doc);
}

// The router's title is the title of the dock page, including the change the dock makes after it has read its config.json
function FollowTitle(doc) {
    try {
        const copy = () => { document.title = doc.title || 'Printer Bot'; };
        copy();
        titleObserver = new MutationObserver(copy);
        titleObserver.observe(doc.querySelector('title') || doc.head, { childList: true, characterData: true, subtree: true });
    } catch (e) { }
}

// The dock tells this page which backend version it saw. If that points to another dock page, the frame is swapped. A dock page reports again when
// the version changes while it is open, which is how a program update reaches this page. See MAX_SWITCHES and MAX_UPDATE_SWITCHES for the two budgets.
window.addEventListener('message', (event) => {
    if (!current || event.source !== current.frame.contentWindow || event.origin !== location.origin) return;
    const data = event.data;
    if (!isObj(data) || data.printerBot !== 'backend' || typeof data.version !== 'string') return;
    const version = str(data.version, 40);
    const later = current.reported !== null && current.reported !== version;      // this page named another version before: the backend changed under it
    current.reported = version;
    RememberVersion(version);
    backendVersion = version;
    RefreshBanner();
    const next = currentManifest && PickFrontend(currentManifest, version);
    if (!next || next.page === current.entry.page) return;
    if (frameFailures.get(next.page) >= 2) return;
    if (later ? updateSwitches >= MAX_UPDATE_SWITCHES : switches >= MAX_SWITCHES) {
        console.warn(`[Printer Bot router] The dock reported backend ${version}. The frame was already swapped ${later ? updateSwitches : switches} times, so it stays.`);
        return;
    }
    if (later) updateSwitches++; else switches++;
    ShowFrame(next, `the dock reported backend ${version}`);
});

// quiet is true for the automatic retry after an error. The error stays on the screen until the new attempt has something else to show.
async function Start(quiet) {
    const run = ++runId;
    clearTimeout(retryTimer);
    RemoveFrame();
    switches = 0;
    updateSwitches = 0;
    frameFailures.clear();
    backendVersion = null;
    backendPrerelease = false;
    RefreshBanner();
    if (!quiet) SetView('loading', 'Loading Printer Bot…', false);
    try {
        let manifest;
        try {
            const loaded = await LoadManifest();
            if (run !== runId) return;
            if (MaybeSelfUpdate(loaded.router)) return;
            if (!loaded.manifest) throw new Error('it has no list of dock pages');
            manifest = loaded.manifest;
        }
        catch (err) {
            if (run === runId) Fail(`Could not load versions.json (${messageOf(err)}).`, true);
            return;
        }
        if (manifest.frontends.length === 0) { Fail('versions.json lists no dock page this router can use.', true); return; }
        currentManifest = manifest;

        SetView('loading', 'Looking for Streamer.bot…', false);
        const probe = await ProbeBackend(manifest.actionId);
        if (run !== runId) return;

        let backend = null, why;
        if (probe.kind === 'version') {
            RememberVersion(probe.version);
            backend = probe.version;
            backendVersion = probe.version;
            backendPrerelease = probe.prereleaseUpdates === true;
            why = `the action reports version "${probe.version}"`;
        }
        else if (probe.kind === 'no-action') {
            ForgetVersion();
            why = 'the action is not in Streamer.bot yet';
        }
        else {
            const kept = ReadRemembered();
            backend = kept.version;
            why = `no answer from Streamer.bot (${probe.why}), ${backend !== null ? `remembered version "${backend}"`
                : kept.expired !== null ? `the remembered version "${kept.expired}" is too old to trust` : 'nothing remembered'}`;
        }
        ShowFrame(PickFrontend(manifest, backend), why);
        RefreshBanner();
    }
    catch (err) {
        console.error('[Printer Bot router] Unexpected error:', err);
        if (run === runId) Fail(`Something went wrong (${messageOf(err)}).`, false);
    }
}

on('retry-button', 'click', () => Start(false));
on('banner-hide-button', 'click', HideBanner);
on('banner-code-button', 'click', () => { ToggleImportCode().catch(err => console.error('[Printer Bot router] Show import code failed:', err)); });
on('import-copy-button', 'click', () => { CopyImportCode().catch(err => console.error('[Printer Bot router] Copy failed:', err)); });
if (typeof ResizeObserver === 'function' && $('router-banner')) new ResizeObserver(ApplyBannerOffset).observe($('router-banner'));
else window.addEventListener('resize', ApplyBannerOffset);

// The pure parts are public so that tests can call them
window.PrinterBotRouter = Object.freeze({ ROUTER_BUILD, ParseVersion, CompareVersionTexts, IsPrerelease, NormalizeManifest, PickFrontend, NeedsImportNotice, ImportFileFor, ImportText, Sha256Hex, ReadCapped });

if (window.name === FRAME_NAME) SetView('error', 'This page is the router. It cannot open inside the dock frame.', false);
else Start(false);
