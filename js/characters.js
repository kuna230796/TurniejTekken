/* Database-backed game and character catalogue. The old Tekken 7 pool is migrated automatically. */
(function () {
    'use strict';
    const P = window.TekkenPlatform = window.TekkenPlatform || {};
    const C = P.Characters = {};
    const esc = P.escapeHTML;
    const requireAdmin = (action = 'zmieniać bazę gier i postaci') => {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) {
            showToast(`Tylko zalogowany organizator może ${action}.`, 'error');
            return false;
        }
        return true;
    };

    C.activeGameId = () => (typeof tournament !== 'undefined' && tournament.activeGameId) || P.data.games[0]?.id || 'tekken7';
    C.currentEntries = () => P.data.characters.filter(ch => ch.gameId === C.activeGameId() && ch.active !== false).sort((a,b) => a.name.localeCompare(b.name, 'pl'));
    C.currentNames = () => [...new Set(C.currentEntries().map(ch => ch.name))];

    C.migrateLegacyCharacters = function () {
        const gameId = 'tekken7';
        if (!P.data.games.some(g => g.id === gameId)) P.data.games.unshift({ id: gameId, name: 'Tekken 7', active: true, createdAt: new Date().toISOString() });
        const existingTekkenEntries = P.data.characters.filter(c => c.gameId === gameId);
        const defaults = typeof DEFAULT_TEKKEN_CHARACTERS !== 'undefined' ? DEFAULT_TEKKEN_CHARACTERS : [];
        if (!P.data.legacyCharacterMigrationComplete && existingTekkenEntries.length === 0) {
            defaults.forEach((name, idx) => P.data.characters.push({ id: `tekken7_char_${idx + 1}`, gameId, name, active: true, source: 'default' }));
        }
        // Rebuild after seeding defaults; otherwise a legacy custom entry could duplicate a default.
        const exists = new Set(P.data.characters.filter(c => c.gameId === gameId).map(c => P.normalizeText(c.name)));
        (tournament.customCharacters || []).forEach(name => {
            const key = P.normalizeText(name);
            if (key && !exists.has(key)) {
                P.data.characters.push({ id: P.makeId('character'), gameId, name, active: true, source: 'legacy-custom' });
                exists.add(key);
            }
        });
        if (!P.data.legacyCharacterMigrationComplete) Object.entries(tournament.characterOverrides || {}).forEach(([original, renamed]) => {
            const item = P.data.characters.find(c => c.gameId === gameId && c.name === original);
            if (item && renamed) item.name = renamed;
        });
        P.data.legacyCharacterMigrationComplete = true;
    };

    C.mount = function () {
        const setup = document.getElementById('sec-setup');
        if (!setup || document.getElementById('globalCharacterDatabase')) return;
        const card = document.createElement('section');
        card.id = 'globalCharacterDatabase';
        card.className = 'bg-tekken-card border border-tekken-cyan/40 rounded-xl p-5 shadow-xl space-y-4';
        card.innerHTML = `
            <div class="flex flex-wrap justify-between gap-2 items-start"><div><h3 class="font-teko text-2xl text-tekken-cyan uppercase">Baza gier i postaci</h3><p class="text-[10px] text-gray-400">Lista jest przechowywana w bazie platformy, niezależnie od resetu bieżącego turnieju.</p></div><span class="text-[9px] text-emerald-300 bg-emerald-950/30 px-2 py-1 rounded">BAZA GLOBALNA</span></div>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label class="text-[10px] text-gray-400 font-bold uppercase md:col-span-1">Gra aktywna w bieżącym turnieju<select id="activeGameSelect" onchange="TekkenPlatform.Characters.setActiveGame(this.value)" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></select></label>
                <form onsubmit="TekkenPlatform.Characters.addGame(event)" class="flex gap-2 md:col-span-2 items-end"><label class="flex-1 text-[10px] text-gray-400 font-bold uppercase">Dodaj nową grę<input id="newGameName" maxlength="60" required placeholder="Np. Tekken 8" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label><button class="px-4 py-2 tekken-btn-cyan rounded text-xs font-bold uppercase text-black">Dodaj grę</button></form>
            </div>
            <div class="rounded-lg border border-tekken-cardBorder bg-tekken-bg/70 p-3 space-y-2">
                <div class="text-[10px] text-gray-400 font-bold uppercase">Zasada unikalnej postaci w turnieju</div>
                <div class="flex gap-2">
                    <button id="btn-char-rule-on" type="button" onclick="setEnforceUniqueChars(true)" class="flex-1 px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red">Włączona</button>
                    <button id="btn-char-rule-off" type="button" onclick="setEnforceUniqueChars(false)" class="flex-1 px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white">Wyłączona</button>
                </div>
                <p class="text-[9px] text-gray-500">Gdy zasada jest wyłączona, panel puli postaci znika z panelu gracza.</p>
            </div>
            <form onsubmit="TekkenPlatform.Characters.addCharacter(event)" class="flex flex-wrap gap-2 items-end border-t border-tekken-cardBorder pt-3"><label class="flex-1 min-w-[180px] text-[10px] text-gray-400 font-bold uppercase">Dodaj postać do wybranej gry<input id="newGlobalCharacterName" maxlength="60" required placeholder="Nazwa postaci" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label><button class="px-4 py-2 bg-gray-800 border border-tekken-cyan/50 rounded text-xs font-bold text-tekken-cyan uppercase">Dodaj postać</button></form>
            <div class="flex flex-wrap justify-between items-center gap-2"><h4 class="font-teko text-xl text-white uppercase">Postacie w wybranej grze</h4><span id="globalCharacterCount" class="text-[10px] text-gray-400"></span></div>
            <div id="globalCharacterList" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"></div>
        `;
        setup.appendChild(card);
        C.renderAdmin();
    };

    C.renderAdmin = function () {
        const gameSelect = document.getElementById('activeGameSelect');
        const list = document.getElementById('globalCharacterList');
        if (!gameSelect || !list) return;
        const activeId = C.activeGameId();
        gameSelect.innerHTML = P.data.games.map(game => `<option value="${esc(game.id)}" ${game.id === activeId ? 'selected' : ''}>${esc(game.name)}</option>`).join('');
        const entries = C.currentEntries();
        const count = document.getElementById('globalCharacterCount'); if (count) count.textContent = `${entries.length} aktywnych postaci`;
        list.innerHTML = entries.length ? entries.map(ch => `<div class="bg-tekken-bg border border-tekken-cardBorder rounded-lg p-2 flex items-center gap-2"><input value="${esc(ch.name)}" maxlength="60" onchange="TekkenPlatform.Characters.renameCharacter('${ch.id}',this.value)" class="min-w-0 flex-1 bg-tekken-card border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-white"><button type="button" onclick="TekkenPlatform.Characters.removeCharacter('${ch.id}')" class="px-2 py-1.5 bg-rose-950/60 border border-rose-800 rounded text-rose-200 text-[9px] font-bold uppercase">Usuń</button></div>`).join('') : '<div class="text-xs text-gray-500">Brak postaci w tej grze. Dodaj je powyżej.</div>';
        const legacyHost = document.getElementById('customCharactersList');
        const legacyCount = document.getElementById('customCharactersCount');
        if (legacyHost) legacyHost.innerHTML = entries.map(ch => `<div class="bg-tekken-bg border border-tekken-cardBorder rounded p-2 text-xs text-white">${esc(ch.name)}</div>`).join('');
        if (legacyCount) legacyCount.textContent = `${entries.length} postaci w bazie`;
        C.renderRuleSetting();
        C.applyPlayerVisibility();
    };

    C.renderRuleSetting = function () {
        const enabled = tournament.enforceUniqueChars !== false;
        const btnOn = document.getElementById('btn-char-rule-on');
        const btnOff = document.getElementById('btn-char-rule-off');
        if (!btnOn || !btnOff) return;
        btnOn.className = enabled
            ? 'flex-1 px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red'
            : 'flex-1 px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white';
        btnOff.className = !enabled
            ? 'flex-1 px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red'
            : 'flex-1 px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white';
    };

    C.setActiveGame = function (gameId) {
        if (!requireAdmin('wybrać grę aktywną w turnieju')) return;
        const game = P.data.games.find(g => g.id === gameId);
        if (!game) return;
        const hasPlayed = (tournament.groups || []).some(g => (g.matches || []).some(m => m.played)) || (tournament.knockout?.rounds || []).some(r => (r.matches || []).some(m => m.played));
        if (hasPlayed && tournament.activeGameId !== gameId && !confirm('W turnieju są już zapisane wyniki. Zmiana gry zmieni pulę postaci dla kolejnych meczów, ale nie zmieni zapisanych wyników. Kontynuować?')) {
            C.renderAdmin(); return;
        }
        tournament.activeGameId = gameId;
        P.save(); saveAndSync();
        C.renderAdmin();
        if (typeof renderPlayerPanel === 'function') renderPlayerPanel();
        showToast(`Aktywna gra: ${game.name}.`, 'success');
    };

    C.addGame = function (event) {
        event.preventDefault();
        if (!requireAdmin('dodawać gry')) return;
        const input = document.getElementById('newGameName');
        const name = input.value.trim();
        if (!name) return;
        if (P.data.games.some(g => P.normalizeText(g.name) === P.normalizeText(name))) { showToast('Taka gra już istnieje.', 'error'); return; }
        const id = `game_${P.makeId('')}`.replace(/[^a-zA-Z0-9_-]/g, '_');
        P.data.games.push({ id, name, active: true, createdAt: new Date().toISOString() });
        input.value = '';
        P.save(); C.renderAdmin();
        showToast(`Dodano grę ${name}.`, 'success');
    };

    C.addCharacter = function (event) {
        event.preventDefault();
        if (!requireAdmin('dodawać postacie')) return;
        const input = document.getElementById('newGlobalCharacterName');
        const name = input.value.trim();
        if (!name) return;
        const gameId = C.activeGameId();
        if (P.data.characters.some(ch => ch.gameId === gameId && P.normalizeText(ch.name) === P.normalizeText(name))) { showToast('Ta postać już istnieje w wybranej grze.', 'error'); return; }
        P.data.characters.push({ id: P.makeId('character'), gameId, name, active: true, source: 'custom', createdAt: new Date().toISOString() });
        input.value = ''; P.save(); C.renderAdmin();
        if (typeof renderPlayerPanel === 'function') renderPlayerPanel();
        showToast(`Dodano postać ${name}.`, 'success');
    };

    C.renameCharacter = function (characterId, newName) {
        if (!requireAdmin('zmieniać nazwy postaci')) return;
        const ch = P.data.characters.find(c => c.id === characterId);
        const name = String(newName || '').trim();
        if (!ch || !name) { C.renderAdmin(); return; }
        if (P.data.characters.some(c => c.id !== ch.id && c.gameId === ch.gameId && P.normalizeText(c.name) === P.normalizeText(name))) { showToast('Taka postać już istnieje w tej grze.', 'error'); C.renderAdmin(); return; }
        ch.name = name; ch.updatedAt = new Date().toISOString(); P.save(); C.renderAdmin();
        if (typeof renderPlayerPanel === 'function') renderPlayerPanel();
        showToast('Zmieniono nazwę postaci.', 'success');
    };

    C.removeCharacter = function (characterId) {
        if (!requireAdmin('usuwać postacie')) return;
        const ch = P.data.characters.find(c => c.id === characterId);
        if (!ch || !confirm(`Usunąć postać ${ch.name} z aktywnej puli? Zapisane wyniki pozostaną bez zmian.`)) return;
        P.data.characters = P.data.characters.filter(c => c.id !== characterId);
        P.save(); C.renderAdmin();
        if (typeof renderPlayerPanel === 'function') renderPlayerPanel();
        showToast('Usunięto postać z bazy.', 'success');
    };

    C.applyPlayerVisibility = function () {
        const grid = document.getElementById('playerCharacterPoolGrid');
        const card = grid?.closest('.bg-tekken-card');
        const panel = document.getElementById('playerCharacterPoolDetails') || card;
        if (panel) panel.classList.toggle('hidden', tournament.enforceUniqueChars === false);
        const select = document.getElementById('pModalMyChar');
        if (select) {
            select.required = tournament.enforceUniqueChars !== false;
            const wrapper = select.closest('div');
            if (wrapper) wrapper.classList.toggle('opacity-60', tournament.enforceUniqueChars === false);
        }
    };

    // Override the legacy pool getters; existing match entry and validation functions keep working.
    window.getCharacterPoolEntries = function () {
        return C.currentEntries().map(ch => ({ key: ch.id, name: ch.name, isCustom: ch.source === 'custom', characterId: ch.id, gameId: ch.gameId }));
    };
    window.getFullCharacterList = function () { return C.currentNames(); };
    window.renderCustomCharacters = function () { C.renderAdmin(); };
    window.addCustomCharacter = function (event) { C.addCharacter(event); };
    window.removeCustomCharacter = function (idx) {
        const ch = C.currentEntries()[Number(idx)]; if (ch) C.removeCharacter(ch.id);
    };
    window.renameCharacterByIndex = function (idx) {
        const ch = C.currentEntries()[Number(idx)];
        if (!ch) return;
        const name = prompt('Nowa nazwa postaci:', ch.name);
        if (name != null) C.renameCharacter(ch.id, name);
    };
    window.renameCharacter = function (characterKey, newName) { C.renameCharacter(characterKey, newName); };

    C.renderPlayerUsage = function () { if (P.Archive?.renderCharacterUsage) P.Archive.renderCharacterUsage(); };
    C.mount();
})();
