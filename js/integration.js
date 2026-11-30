/* Integration adapters: connects the new platform modules with the preserved v5 tournament engine. */
(function () {
    'use strict';
    const P = window.TekkenPlatform = window.TekkenPlatform || {};
    const A = P.Archive, U = P.Profiles, C = P.Characters;
    const requireOrganizer = (action = 'wykonać tę operację') => {
        if (typeof isAdminLoggedIn !== 'undefined' && isAdminLoggedIn === true) return true;
        if (typeof showToast === 'function') showToast(`Tylko zalogowany organizator może ${action}.`, 'error');
        return false;
    };

    function ensureRegistrationControls() {
        const setup = document.getElementById('sec-setup');
        if (!setup || document.getElementById('registrationControls')) return;
        const card = document.createElement('section');
        card.id = 'registrationControls';
        card.className = 'bg-tekken-card border border-emerald-700/40 rounded-xl p-4 shadow-lg';
        const firstGrid = setup.querySelector(':scope > .grid');
        if (firstGrid) firstGrid.insertAdjacentElement('afterend', card); else setup.prepend(card);
        U.renderRegistrationControls();
    }

    function ensurePlayerCharacterUsage() {
        const dash = document.getElementById('playerDashboardSection');
        if (!dash || document.getElementById('playerCharacterUsageCard')) return;
        const card = document.createElement('section');
        card.id = 'playerCharacterUsageCard';
        card.className = 'bg-tekken-card border border-tekken-gold/30 rounded-xl p-4 space-y-3';
        card.innerHTML = '<div><h3 class="font-teko text-xl text-tekken-gold uppercase">Najczęściej wybierane postacie turnieju</h3><p class="text-[10px] text-gray-500">Zliczane z zatwierdzonych wyników.</p></div><div id="playerCharacterUsage" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div>';
        const active = document.getElementById('playerActiveDashboard');
        if (active) active.appendChild(card); else dash.appendChild(card);
    }

    function renderExtended() {
        if (!P.loaded) return;
        ensureRegistrationControls();
        ensurePlayerCharacterUsage();
        U?.organizeDashboard?.();
        U?.renderRegistrationControls?.();
        U?.renderPendingApplications?.();
        A?.renderAll?.();
        C?.renderAdmin?.();
        C?.applyPlayerVisibility?.();
        A?.renderCharacterUsage?.();
        U?.renderPlayerPanel?.();
    }

    // Keep the existing app role, tab and rendering flows; add the extra platform panels after them.
    if (typeof window.renderSetup === 'function') {
        const original = window.renderSetup;
        window.renderSetup = function (...args) {
            const result = original.apply(this, args);
            if (P.loaded) {
                ensureRegistrationControls();
                U?.renderRegistrationControls?.();
                U?.renderPendingApplications?.();
                A?.renderAll?.();
                C?.renderAdmin?.();
            }
            return result;
        };
    }

    if (typeof window.renderPlayerPanel === 'function') {
        const original = window.renderPlayerPanel;
        window.renderPlayerPanel = function (...args) {
            const result = original.apply(this, args);
            ensurePlayerCharacterUsage();
            U?.organizeDashboard?.();
            U?.renderPlayerPanel?.();
            C?.applyPlayerVisibility?.();
            A?.renderCharacterUsage?.();
            return result;
        };
    }

    if (typeof window.renderApp === 'function') {
        const original = window.renderApp;
        window.renderApp = function (...args) {
            const result = original.apply(this, args);
            if (P.loaded) {
                const changed = P.ensureCurrentTournamentProfiles?.();
                if (changed) P.save(false);
                renderExtended();
            }
            return result;
        };
    }

    if (typeof window.updateRegistrationFormLockStatus === 'function') {
        window.updateRegistrationFormLockStatus = function () {
            const open = tournament.registrationOpen !== false;
            const notice = document.getElementById('registrationLockedNotice');
            const fields = document.getElementById('registerFields');
            if (notice) {
                notice.classList.toggle('hidden', open);
                notice.textContent = open ? '' : 'Zapisy na turniej zostały zamknięte przez organizatora.';
            }
            if (fields) fields.classList.toggle('hidden', !open);
        };
    }

    if (U?.handlePlayerRegister) window.handlePlayerRegister = U.handlePlayerRegister;

    if (typeof window.approvePlayer === 'function') {
        const originalApprove = window.approvePlayer;
        window.approvePlayer = function (index) {
            if (!requireOrganizer('zatwierdzać zgłoszenia graczy')) return;
            const player = tournament.players[Number(index)];
            if (!player) return;
            if (player.paymentStatus !== 'paid') {
                showToast('Najpierw potwierdź płatność gracza.', 'error');
                return;
            }
            const rankInput = document.getElementById(`pendingRank_${index}`);
            const groupSelect = document.getElementById(`pendingGroup_${index}`);
            if (rankInput) player.rank = Math.max(0, Number(rankInput.value) || 0);
            const suggestedRank = Number(player.suggestedRank ?? player.rank) || 0;
            if (Number(player.rank) !== suggestedRank) player.rankSource = 'manual';
            const targetGroup = groupSelect?.value || player.manualGroup || 'A';
            player.manualGroup = targetGroup;
            const result = originalApprove.call(this, index);
            const approved = tournament.players[Number(index)];
            if (approved?.status === 'approved') {
                if (approved.rankSource !== 'suggested' && approved.rankSource !== 'debut') approved.rankSource = 'manual';
                if (tournament.groups?.length && tournament.status === 'groups') {
                    U.attachPlayerToGroup(approved, targetGroup);
                }
                P.save(); saveAndSync();
                U.renderPendingApplications();
            }
            return result;
        };
    }

    window.approveAllPendingPlayers = function () {
        if (!requireOrganizer('zatwierdzać zgłoszenia graczy')) return;
        const pending = tournament.players.map((p, index) => ({ p, index })).filter(x => x.p.status === 'pending' && x.p.paymentStatus === 'paid');
        if (!pending.length) { showToast('Brak zgłoszeń z potwierdzoną płatnością.', 'info'); return; }
        pending.forEach(({ p, index }) => {
            const rankEl = document.getElementById(`pendingRank_${index}`);
            const groupEl = document.getElementById(`pendingGroup_${index}`);
            if (rankEl) p.rank = Math.max(0, Number(rankEl.value) || 0);
            if (groupEl) p.manualGroup = groupEl.value;
            const suggestedRank = Number(p.suggestedRank ?? p.rank) || 0;
            if (Number(p.rank) !== suggestedRank) p.rankSource = 'manual';
            else if (p.rankSource !== 'suggested' && p.rankSource !== 'debut') p.rankSource = 'manual';
            p.status = 'approved'; p.approvedAt = new Date().toISOString();
            if (tournament.groups?.length && tournament.status === 'groups') U.attachPlayerToGroup(p, p.manualGroup);
        });
        P.save(); saveAndSync();
        if (typeof renderApp === 'function') renderApp();
        showToast(`Zaakceptowano ${pending.length} opłaconych zgłoszeń.`, 'success');
    };

    if (typeof window.updatePlayerRank === 'function') {
        const original = window.updatePlayerRank;
        window.updatePlayerRank = function (...args) {
            const result = original.apply(this, args);
            const index = Number(args[0]);
            const approved = tournament.players.filter(p => p.status !== 'pending');
            if (approved[index]) { approved[index].rankSource = 'manual'; saveAndSync(); }
            return result;
        };
    }

    if (typeof window.confirmAndGenerateGroups === 'function') {
        const original = window.confirmAndGenerateGroups;
        window.confirmAndGenerateGroups = function (...args) {
            if (!requireOrganizer('generować grupy')) return;
            (tournament.players || []).filter(p => p.status === 'approved').forEach(player => {
                if (player.rankSource === 'suggested' && player.profileId && A) {
                    player.rank = A.rankForProfile(player.profileId);
                }
            });
            const result = original.apply(this, args);
            tournament.registrationOpen = tournament.registrationOpen !== false;
            P.save();
            U?.renderRegistrationControls?.();
            return result;
        };
    }

    if (typeof window.addPlayerManually === 'function') {
        const original = window.addPlayerManually;
        window.addPlayerManually = function (...args) {
            const before = tournament.players.length;
            const result = original.apply(this, args);
            if (tournament.players.length > before) {
                const added = tournament.players[tournament.players.length - 1];
                added.rankSource = 'manual';
                const profile = P.createProfile({ nickname: added.name, legacyImported: false });
                added.profileId = profile.id; profile.linkedAccountId = added.id;
                P.save(); saveAndSync();
            }
            return result;
        };
    }

    if (typeof window.resetTournament === 'function') {
        const original = window.resetTournament;
        window.resetTournament = function (...args) {
            if (!requireOrganizer('resetować turniej')) return;
            const oldAccountIds = new Set((tournament.players || []).map(p => p.id));
            P.data.profiles.forEach(profile => { if (oldAccountIds.has(profile.linkedAccountId)) profile.linkedAccountId = null; });
            P.save();
            const result = original.apply(this, args);
            if (tournament) {
                tournament.instanceId = P.makeId('tournament');
                tournament.registrationOpen = true;
                tournament.activeGameId = P.data.games[0]?.id || 'tekken7';
                tournament.customCharacters = [];
                tournament.characterOverrides = {};
                tournament.branding = { mode: 'system', roman: 'I', title: 'Turniej', accent: 'w Tekken 7', subtitle: '', ...(tournament.branding || {}), mode: 'system' };
                tournament.messages = tournament.messages || [];
                tournament.seriesConfig = tournament.seriesConfig || { semi: 2, final: 3, thirdPlace: 3 };
                saveAndSync();
            }
            renderExtended();
            return result;
        };
    }

    if (typeof window.switchTab === 'function') {
        const original = window.switchTab;
        window.switchTab = function (tabId, ...args) {
            const result = original.call(this, tabId, ...args);
            if (tabId === 'archive') A?.renderAll?.();
            return result;
        };
    }

    // The existing player result form permits an empty character when the unique-character rule is off.
    const coreScriptText = null;
    const originalRenderCharacterPool = window.renderPlayerCharacterPool;
    if (typeof originalRenderCharacterPool === 'function') {
        window.renderPlayerCharacterPool = function (...args) {
            const result = originalRenderCharacterPool.apply(this, args);
            C?.applyPlayerVisibility?.();
            return result;
        };
    }

    // Wrap the old result submission once so that an empty character is accepted when the rule is disabled.
    // The exact validation branch in core.js is patched during packaging as a minimal compatibility change.

    const originalOnload = window.onload;
    window.onload = async function (event) {
        if (typeof originalOnload === 'function') await originalOnload.call(this, event);
        try {
            await P.init();
            C?.migrateLegacyCharacters?.();
            P.ensureCurrentTournamentProfiles?.();
            if (typeof tournament !== 'undefined') {
                if (!tournament.activeGameId) tournament.activeGameId = P.data.games[0]?.id || 'tekken7';
            }
            P.save(true);
            ensureRegistrationControls();
            ensurePlayerCharacterUsage();
            U?.mount?.();
            renderExtended();
            if (typeof renderApp === 'function') renderApp();
        } catch (error) {
            console.error('Platform extension initialization failed:', error);
            showToast('Nie udało się wczytać archiwum/profili. Bieżący turniej pozostaje dostępny.', 'warning');
        }
    };

    // Full JSON backup includes the active tournament AND the persistent platform database.
    // Legacy v5 JSON files (a raw tournament object) remain importable.
    P.createFullBackup = function () {
        return {
            format: 'tekken7-platform-backup', version: 2,
            exportedAt: new Date().toISOString(),
            tournament: JSON.parse(JSON.stringify(tournament)),
            platformData: JSON.parse(JSON.stringify(P.data))
        };
    };

    P.importBackupObject = function (parsed) {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Nieprawidłowy format JSON.');
        let incomingTournament, incomingPlatform = null, isFull = false;
        if (parsed.format === 'tekken7-platform-backup' || (parsed.tournament && parsed.platformData)) {
            incomingTournament = parsed.tournament;
            incomingPlatform = parsed.platformData;
            isFull = true;
            if (!incomingPlatform || typeof incomingPlatform !== 'object' || !Array.isArray(incomingPlatform.profiles) || !Array.isArray(incomingPlatform.archives)) {
                throw new Error('Plik kopii platformy nie zawiera poprawnych profili i archiwum.');
            }
        } else {
            // v5 and earlier exports stored only the tournament object.
            incomingTournament = parsed;
        }
        if (!incomingTournament || typeof incomingTournament !== 'object' || !Array.isArray(incomingTournament.players)) {
            throw new Error('Plik nie zawiera poprawnych danych bieżącego turnieju.');
        }
        normalizeTournamentData(incomingTournament);
        tournament = incomingTournament;
        if (isFull) {
            P.data = P.normalize(incomingPlatform);
            if (!P.firebaseReady) P._replaceRemoteOnFirstSnapshot = true;
        }
        P.ensureCurrentTournamentProfiles?.();
        P.loaded = true;
        P.save(false);
        saveAndSync();
        try { localStorage.removeItem('loggedPlayerId'); } catch (error) {}
        loggedPlayer = null;
        renderApp();
        renderExtended();
        if (P.firebaseReady) { P._replaceRemoteOnFirstSnapshot = false; P.save(true); }
        return { full: isFull, players: tournament.players.length, profiles: P.data.profiles.length, archives: P.data.archives.length };
    };

    window.exportData = function () {
        if (!requireOrganizer('eksportować pełną bazę turnieju')) return;
        try {
            const payload = P.createFullBackup();
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url; link.download = `tekken7_pelna_kopia_${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
            showToast('Wyeksportowano pełną kopię: turniej, profile, archiwa, wiadomości i bazę postaci.', 'success');
        } catch (error) {
            console.error('Full backup export failed:', error);
            showToast('Nie udało się wyeksportować pełnej kopii JSON.', 'error');
        }
    };

    window.importData = function (event) {
        if (!requireOrganizer('importować pełną bazę turnieju')) {
            if (event?.target) event.target.value = '';
            return;
        }
        const file = event?.target?.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () {
            if (!requireOrganizer('importować pełną bazę turnieju')) return;
            try {
                const result = P.importBackupObject(JSON.parse(reader.result));
                showToast(result.full
                    ? `Przywrócono pełną bazę: ${result.players} graczy, ${result.profiles} profili, ${result.archives} archiwów.`
                    : `Przywrócono starszą kopię turnieju: ${result.players} graczy. Profile i archiwum platformy zachowano.`, 'success');
            } catch (error) {
                console.error('JSON import failed:', error);
                showToast(error.message || 'Nie udało się zaimportować pliku JSON.', 'error');
            } finally {
                if (event?.target) event.target.value = '';
            }
        };
        reader.onerror = function () { showToast('Nie udało się odczytać pliku JSON.', 'error'); };
        reader.readAsText(file);
    };

    P.refreshUI = renderExtended;
})();
