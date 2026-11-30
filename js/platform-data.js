/*
 * Platform data layer for Tekken Tournament.
 * Keeps archives, player identities, games, characters and private-message records
 * separate from the active tournament object so resetTournament() cannot erase them.
 */
(function () {
    'use strict';
    const P = window.TekkenPlatform = window.TekkenPlatform || {};
    const STORAGE_KEY = 'tekken7_platform_data_v2';
    const PLATFORM_VERSION = 2;

    const makeId = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    const normalizeText = (value) => String(value || '').trim().toLocaleLowerCase('pl-PL').replace(/\s+/g, ' ');
    const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    function defaultData() {
        const defaultChars = (typeof DEFAULT_TEKKEN_CHARACTERS !== 'undefined' && Array.isArray(DEFAULT_TEKKEN_CHARACTERS))
            ? DEFAULT_TEKKEN_CHARACTERS : [];
        return {
            schemaVersion: PLATFORM_VERSION,
            updatedAt: new Date().toISOString(),
            games: [{ id: 'tekken7', name: 'Tekken 7', active: true, createdAt: new Date().toISOString() }],
            characters: defaultChars.map((name, index) => ({ id: `tekken7_char_${index + 1}`, gameId: 'tekken7', name, active: true, source: 'default' })),
            profiles: [],
            archives: [],
            manualStats: [],
            privateMessages: [],
            settings: { registrationOpen: true }
        };
    }

    function normalize(data) {
        const result = data && typeof data === 'object' ? data : defaultData();
        const defaults = defaultData();
        result.schemaVersion = PLATFORM_VERSION;
        if (!Array.isArray(result.games) || !result.games.length) result.games = defaults.games;
        if (!Array.isArray(result.characters)) result.characters = defaults.characters;
        if (!Array.isArray(result.profiles)) result.profiles = [];
        if (!Array.isArray(result.archives)) result.archives = [];
        if (!Array.isArray(result.manualStats)) result.manualStats = [];
        if (!Array.isArray(result.privateMessages)) result.privateMessages = [];
        if (!result.settings || typeof result.settings !== 'object') result.settings = { registrationOpen: true };
        if (result.settings.registrationOpen === undefined) result.settings.registrationOpen = true;
        result.games = result.games.filter(g => g && g.id && g.name).map(g => ({ active: true, ...g }));
        result.characters = result.characters.filter(c => c && c.gameId && c.name).map(c => ({ active: true, ...c }));
        result.profiles = result.profiles.filter(p => p && p.id).map(p => ({
            aliases: [], linkedAccountId: null, firstName: '', lastName: '', realNameVisibility: 'admins', gender: 'Wolę nie podawać',
            createdAt: new Date().toISOString(), ...p, aliases: Array.isArray(p.aliases) ? p.aliases : []
        }));
        result.archives = result.archives.filter(a => a && a.id).map(a => ({ includeInAllTime: true, ...a }));
        result.privateMessages = result.privateMessages.filter(m => m && m.id && m.fromProfileId && m.toProfileId && m.text);
        result.updatedAt = result.updatedAt || new Date().toISOString();
        return result;
    }

    function saveLocal() {
        if (!P.data) return;
        P.data.updatedAt = new Date().toISOString();
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(P.data)); } catch (error) { console.warn('Platform localStorage save failed', error); }
        try {
            if (typeof db !== 'undefined' && db) {
                const tx = db.transaction('store', 'readwrite');
                tx.objectStore('store').put({ id: 'platform_data', data: P.data });
            }
        } catch (error) { console.warn('Platform IndexedDB save failed', error); }
    }

    function saveRemote() {
        try {
            if (typeof firebaseDb !== 'undefined' && firebaseDb && P.firebaseReady) {
                firebaseDb.ref('platform_data').set(P.data).catch(error => console.warn('Platform Firebase save failed', error));
            }
        } catch (error) { console.warn('Platform Firebase save failed', error); }
    }

    P.normalize = normalize;
    P.makeId = makeId;
    P.normalizeText = normalizeText;
    P.escapeHTML = escapeHTML;
    P.data = normalize(defaultData());
    P.loaded = false;
    P.firebaseReady = false;
    P.remoteLoaded = false;
    P.save = function (remote = true) {
        saveLocal();
        if (remote) saveRemote();
    };
    P.findProfile = (profileId) => P.data.profiles.find(p => p.id === profileId) || null;
    P.findProfileByNickname = (nickname) => {
        const key = normalizeText(nickname);
        return P.data.profiles.find(p => normalizeText(p.nickname) === key || (p.aliases || []).some(alias => normalizeText(alias) === key)) || null;
    };
    P.createProfile = function (data = {}) {
        const nickname = String(data.nickname || '').trim();
        const forceNew = data.forceNew === true;
        const payload = { ...data };
        delete payload.forceNew;
        const existing = !forceNew && nickname ? P.findProfileByNickname(nickname) : null;
        if (existing) return existing;
        const profile = {
            id: makeId('profile'), nickname, aliases: [], firstName: '', lastName: '',
            realNameVisibility: 'admins', gender: 'Wolę nie podawać', linkedAccountId: null,
            createdAt: new Date().toISOString(), ...payload
        };
        if (!profile.id) profile.id = makeId('profile');
        P.data.profiles.push(profile);
        return profile;
    };

    P.ensureCurrentTournamentProfiles = function () {
        if (typeof tournament === 'undefined' || !tournament || !Array.isArray(tournament.players)) return false;
        let changed = false;
        if (!tournament.instanceId) { tournament.instanceId = makeId('tournament'); changed = true; }
        if (!tournament.activeGameId || !P.data.games.some(g => g.id === tournament.activeGameId)) {
            tournament.activeGameId = P.data.games[0]?.id || 'tekken7';
            changed = true;
        }
        if (tournament.registrationOpen === undefined) { tournament.registrationOpen = true; changed = true; }
        tournament.players.forEach(player => {
            if (player.paymentStatus === undefined) {
                player.paymentStatus = player.status === 'approved' ? 'paid' : 'unpaid';
                changed = true;
            }
            const linkedProfile = player.profileId ? P.findProfile(player.profileId) : null;
            if (linkedProfile && (!linkedProfile.linkedAccountId || linkedProfile.linkedAccountId === player.id)) {
                if (!linkedProfile.linkedAccountId && player.status !== 'archived') linkedProfile.linkedAccountId = player.id;
                return;
            }
            let profile = P.findProfileByNickname(player.name);
            if (profile?.linkedAccountId && profile.linkedAccountId !== player.id) profile = null;
            if (!profile) {
                profile = P.createProfile({
                    nickname: player.name,
                    firstName: player.firstName || '',
                    lastName: player.lastName || '',
                    realNameVisibility: player.realNameVisibility || 'admins',
                    gender: player.gender || 'Wolę nie podawać',
                    legacyImported: true,
                    forceNew: true
                });
            }
            player.profileId = profile.id;
            if (!profile.linkedAccountId && player.status !== 'archived') profile.linkedAccountId = player.id;
            changed = true;
        });
        return changed;
    };

    P.mergeRemote = function (remoteData) {
        const remote = normalize(remoteData);
        const local = normalize(P.data);
        const mergeById = (a, b) => {
            const map = new Map();
            [...(a || []), ...(b || [])].forEach(item => {
                const prev = map.get(item.id);
                if (!prev || String(item.updatedAt || item.createdAt || '') >= String(prev.updatedAt || prev.createdAt || '')) map.set(item.id, item);
            });
            return [...map.values()];
        };
        remote.games = mergeById(remote.games, local.games);
        remote.characters = mergeById(remote.characters, local.characters);
        remote.profiles = mergeById(remote.profiles, local.profiles);
        remote.archives = mergeById(remote.archives, local.archives);
        remote.manualStats = mergeById(remote.manualStats, local.manualStats);
        remote.privateMessages = mergeById(remote.privateMessages, local.privateMessages);
        remote.settings = { ...local.settings, ...remote.settings };
        P.data = normalize(remote);
    };

    P.init = async function () {
        let local = null;
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) local = JSON.parse(raw);
        } catch (error) { console.warn('Cannot parse local platform data', error); }
        try {
            if (typeof db !== 'undefined' && db) {
                const tx = db.transaction('store', 'readonly');
                const request = tx.objectStore('store').get('platform_data');
                const dbData = await new Promise(resolve => {
                    request.onsuccess = () => resolve(request.result?.data || null);
                    request.onerror = () => resolve(null);
                });
                if (dbData) local = dbData;
            }
        } catch (error) { console.warn('Cannot read platform IndexedDB', error); }
        if (local) P.data = normalize(local);
        const migrated = P.ensureCurrentTournamentProfiles();
        P.loaded = true;
        P.save(false);
        if (migrated && typeof saveAndSync === 'function') saveAndSync();
        P.attachFirebase();
        if (P.Archive && P.Archive.renderAll) P.Archive.renderAll();
        if (P.Profiles && P.Profiles.renderPlayerPanel) P.Profiles.renderPlayerPanel();
        if (P.Characters && P.Characters.renderAdmin) P.Characters.renderAdmin();
    };

    P.attachFirebase = function () {
        try {
            if (typeof firebaseDb === 'undefined' || !firebaseDb || P._firebaseListenerAttached) return;
            P._firebaseListenerAttached = true;
            firebaseDb.ref('platform_data').on('value', snapshot => {
                const remote = snapshot.val();
                const firstSnapshot = !P.remoteLoaded;
                P.remoteLoaded = true;
                P.firebaseReady = true;
                if (remote && firstSnapshot) {
                    if (P._replaceRemoteOnFirstSnapshot) {
                        // A just-imported full backup is authoritative; do not merge back deleted remote rows.
                        P._replaceRemoteOnFirstSnapshot = false;
                        P.ensureCurrentTournamentProfiles();
                        P.save(false);
                        P.save(true);
                    } else {
                        const remoteBeforeMerge = JSON.stringify(normalize(remote));
                        P.mergeRemote(remote);
                        P.ensureCurrentTournamentProfiles();
                        const merged = JSON.stringify(P.data);
                        P.save(false);
                        if (merged !== remoteBeforeMerge) P.save(true);
                    }
                } else if (remote) {
                    P.data = normalize(remote);
                    P.ensureCurrentTournamentProfiles();
                    P.save(false);
                } else {
                    P._replaceRemoteOnFirstSnapshot = false;
                    P.data = normalize(P.data);
                    P.ensureCurrentTournamentProfiles();
                    P.save(true);
                }
                if (typeof renderSetup === 'function' && typeof appRole !== 'undefined' && appRole === 'organizer') renderSetup();
                if (typeof renderPlayerPanel === 'function' && typeof appRole !== 'undefined' && appRole === 'player') renderPlayerPanel();
                if (P.Archive && P.Archive.renderAll) P.Archive.renderAll();
                if (P.Profiles && P.Profiles.renderDirectory) P.Profiles.renderDirectory();
                if (P.Characters && P.Characters.renderAdmin) P.Characters.renderAdmin();
            }, error => console.warn('Platform Firebase listener failed', error));
        } catch (error) { console.warn('Cannot attach platform Firebase listener', error); }
    };

    P.getCurrentProfile = function () {
        if (typeof loggedPlayer === 'undefined' || !loggedPlayer) return null;
        return P.findProfile(loggedPlayer.profileId) || P.findProfileByNickname(loggedPlayer.name);
    };
})();
