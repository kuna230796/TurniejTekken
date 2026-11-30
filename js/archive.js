/* Archive, all-time statistics, historical imports and current-tournament character usage. */
(function () {
    'use strict';
    const P = window.TekkenPlatform = window.TekkenPlatform || {};
    const A = P.Archive = {};
    const esc = P.escapeHTML;
    const requireAdmin = (action = 'zarządzać archiwum i statystykami') => {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) {
            showToast(`Tylko zalogowany organizator może ${action}.`, 'error');
            return false;
        }
        return true;
    };
    const STAGES = [
        ['groups', 'Faza grupowa'], ['round32', '1/16 finału'], ['round16', '1/8 finału'],
        ['quarterfinal', 'Ćwierćfinał'], ['semifinal', 'Półfinał'], ['final', 'Finał'], ['champion', 'Zwycięstwo w turnieju']
    ];

    function stageKey(name, index, total) {
        const n = String(name || '').toLocaleLowerCase('pl-PL');
        if (n.includes('finał') && !n.includes('pół') && !n.includes('ćwierć') && !n.includes('3.')) return 'final';
        if (n.includes('półfina')) return 'semifinal';
        if (n.includes('ćwierć')) return 'quarterfinal';
        if (n.includes('1/16') || n.includes('runda 1/16')) return 'round32';
        if (n.includes('1/8') || n.includes('runda 1/8')) return 'round16';
        if (total - index === 1) return 'final';
        if (total - index === 2) return 'semifinal';
        if (total - index === 3) return 'quarterfinal';
        if (total - index === 4) return 'round16';
        if (total - index === 5) return 'round32';
        return `round_${index + 1}`;
    }

    function newPlayerStat(profileId, name) {
        return { profileId, name, matches: 0, wins: 0, losses: 0, groupMatches: 0, groupWins: 0, groupLosses: 0,
            groupAdvances: 0, groupExits: 0, stageReached: 'groups', stageOrder: 0, stages: {}, placements: {}, characters: {} };
    }

    function accountProfileMap(snapshot) {
        const map = new Map();
        (snapshot.players || []).forEach(p => {
            if (p?.name) map.set(p.name, p.profileId || `nickname:${P.normalizeText(p.name)}`);
        });
        return map;
    }

    function computeTournamentStats(snapshot) {
        const stats = new Map();
        const profileMap = accountProfileMap(snapshot || {});
        const participants = new Map();
        (snapshot.players || []).forEach(p => {
            if (p?.name && p.status !== 'pending') participants.set(p.name, profileMap.get(p.name));
        });
        (snapshot.groups || []).forEach(g => (g.players || []).forEach(p => {
            if (p?.name && !participants.has(p.name)) participants.set(p.name, profileMap.get(p.name) || `nickname:${P.normalizeText(p.name)}`);
        }));
        const getStat = (name) => {
            if (!name || name === 'BYE' || name === 'Oczekiwanie...' || name === 'Oczekiwany') return null;
            const profileId = profileMap.get(name) || participants.get(name) || `nickname:${P.normalizeText(name)}`;
            if (!stats.has(profileId)) stats.set(profileId, newPlayerStat(profileId, name));
            return stats.get(profileId);
        };
        const playedMatch = (match, stage = 'group') => {
            if (!match || !match.played || match.p1Score == null || match.p2Score == null) return;
            const s1 = getStat(match.p1), s2 = getStat(match.p2);
            if (s1) {
                s1.matches++;
                if (match.p1Score > match.p2Score) s1.wins++; else s1.losses++;
                if (stage === 'group') { s1.groupMatches++; if (match.p1Score > match.p2Score) s1.groupWins++; else s1.groupLosses++; }
                if (stage !== 'knockout' && match.p1Char) s1.characters[match.p1Char] = (s1.characters[match.p1Char] || 0) + 1;
            }
            if (s2) {
                s2.matches++;
                if (match.p2Score > match.p1Score) s2.wins++; else s2.losses++;
                if (stage === 'group') { s2.groupMatches++; if (match.p2Score > match.p1Score) s2.groupWins++; else s2.groupLosses++; }
                if (stage !== 'knockout' && match.p2Char) s2.characters[match.p2Char] = (s2.characters[match.p2Char] || 0) + 1;
            }
        };

        (snapshot.groups || []).forEach(group => {
            const matches = Array.isArray(group.matches) && group.matches.length
                ? group.matches
                : (group.rounds || []).flatMap(round => round.matches || []);
            matches.forEach(match => playedMatch(match, 'group'));
        });
        (snapshot.playoffs || []).forEach(match => playedMatch(match, 'playoff'));

        const rounds = snapshot.knockout?.rounds || [];
        const qualified = new Set();
        (rounds[0]?.matches || []).forEach(m => {
            [m.p1, m.p2].forEach(name => { if (name && name !== 'BYE') qualified.add(name); });
        });
        rounds.forEach((round, rIndex) => {
            const key = stageKey(round.name, rIndex, rounds.length);
            const order = STAGES.findIndex(s => s[0] === key);
            (round.matches || []).forEach(match => {
                [match.p1, match.p2].forEach(name => {
                    const st = getStat(name);
                    if (!st) return;
                    if (order > st.stageOrder) { st.stageOrder = order; st.stageReached = key; }
                });
                // For a series, character statistics count each played game; otherwise count the played match pick.
                if (match.played) {
                    const p1 = getStat(match.p1), p2 = getStat(match.p2);
                    const playedGames = (match.games || []).filter(game => game.played);
                    if (playedGames.length) {
                        playedGames.forEach(game => {
                            if (game.p1Char && p1) p1.characters[game.p1Char] = (p1.characters[game.p1Char] || 0) + 1;
                            if (game.p2Char && p2) p2.characters[game.p2Char] = (p2.characters[game.p2Char] || 0) + 1;
                        });
                    } else {
                        if (match.p1Char && p1) p1.characters[match.p1Char] = (p1.characters[match.p1Char] || 0) + 1;
                        if (match.p2Char && p2) p2.characters[match.p2Char] = (p2.characters[match.p2Char] || 0) + 1;
                    }
                }
                playedMatch(match, 'knockout');
            });
        });
        const third = snapshot.knockout?.thirdPlaceMatch;
        if (third) playedMatch(third, 'knockout');

        const finalRound = rounds[rounds.length - 1];
        const finalMatch = finalRound?.matches?.[0];
        const thirdMatch = third;
        const places = new Map();
        if (finalMatch?.played) {
            const champion = finalMatch.p1Score > finalMatch.p2Score ? finalMatch.p1 : finalMatch.p2;
            const runnerUp = finalMatch.p1Score > finalMatch.p2Score ? finalMatch.p2 : finalMatch.p1;
            if (champion) places.set(champion, 1);
            if (runnerUp) places.set(runnerUp, 2);
            const ch = getStat(champion); if (ch) { ch.stageReached = 'champion'; ch.stageOrder = STAGES.length - 1; }
        }
        if (thirdMatch?.played) {
            const thirdPlace = thirdMatch.p1Score > thirdMatch.p2Score ? thirdMatch.p1 : thirdMatch.p2;
            const fourthPlace = thirdMatch.p1Score > thirdMatch.p2Score ? thirdMatch.p2 : thirdMatch.p1;
            if (thirdPlace) places.set(thirdPlace, 3);
            if (fourthPlace) places.set(fourthPlace, 4);
        }
        places.forEach((place, name) => {
            const st = getStat(name);
            if (st) st.placements[place] = (st.placements[place] || 0) + 1;
        });

        const groupMatchesDone = (snapshot.groups || []).length > 0 && (snapshot.groups || []).every(g => {
            const ms = g.matches?.length ? g.matches : (g.rounds || []).flatMap(r => r.matches || []);
            return ms.every(m => m.played);
        });
        const groupPlayerNames = new Set((snapshot.groups || []).flatMap(g => (g.players || []).map(p => p.name)));
        groupPlayerNames.forEach(name => {
            const st = getStat(name);
            if (!st) return;
            if (qualified.has(name)) st.groupAdvances = 1;
            else if (groupMatchesDone) st.groupExits = 1;
        });
        stats.forEach(st => {
            if (st.groupMatches > 0) st.stages.groups = 1;
            if (st.groupAdvances) st.stages.knockout = 1;
            if (st.stageOrder >= 1) st.stages.round32 = 1;
            if (st.stageOrder >= 2) st.stages.round16 = 1;
            if (st.stageOrder >= 3) { st.stages.quarterfinal = 1; st.stages.quarterfinalOrBetter = 1; }
            if (st.stageOrder >= 4) st.stages.semifinal = 1;
            if (st.stageOrder >= 5) st.stages.final = 1;
            if (st.placements[1]) st.stages.champion = 1;
            if (st.placements[1] || st.placements[2] || st.placements[3]) st.stages.podium = 1;
        });
        return [...stats.values()];
    }

    function mergeInto(target, source) {
        target.tournaments += source.tournaments === undefined ? 1 : (Number(source.tournaments) || 0);
        target.matches += source.matches || 0;
        target.wins += source.wins || 0;
        target.losses += source.losses || 0;
        target.groupAdvances += source.groupAdvances || 0;
        target.groupExits += source.groupExits || 0;
        Object.entries(source.stages || {}).forEach(([key, val]) => { target.stages[key] = (target.stages[key] || 0) + (val || 0); });
        Object.entries(source.placements || {}).forEach(([key, val]) => { target.placements[key] = (target.placements[key] || 0) + (val || 0); });
    }

    A.computeTournamentStats = computeTournamentStats;
    A.getAllTimeStats = function () {
        const aggregate = new Map();
        const get = (profileId, name) => {
            if (!aggregate.has(profileId)) aggregate.set(profileId, { profileId, name: name || '', tournaments: 0, matches: 0, wins: 0, losses: 0,
                groupAdvances: 0, groupExits: 0, stages: {}, placements: {} });
            const item = aggregate.get(profileId);
            if (!item.name && name) item.name = name;
            return item;
        };
        (P.data.archives || []).filter(a => a.includeInAllTime !== false).forEach(archive => {
            if (archive.type === 'historical') {
                (archive.manualStats || []).forEach(row => {
                    const item = get(row.profileId, row.name);
                    mergeInto(item, {
                        matches: (Number(row.wins) || 0) + (Number(row.losses) || 0), wins: Number(row.wins) || 0,
                        losses: Number(row.losses) || 0, groupAdvances: row.groupAdvance ? 1 : 0,
                        groupExits: row.groupExit ? 1 : 0,
                        stages: row.stageReached ? { [row.stageReached]: 1 } : {},
                        placements: row.place ? { [row.place]: 1 } : {}
                    });
                });
            } else if (archive.snapshot) {
                computeTournamentStats(archive.snapshot).forEach(row => {
                    const profileId = row.profileId.startsWith('nickname:')
                        ? (P.findProfileByNickname(row.name)?.id || row.profileId) : row.profileId;
                    const item = get(profileId, row.name);
                    mergeInto(item, row);
                });
            }
        });
        (P.data.manualStats || []).forEach(row => {
            if (!row?.profileId) return;
            const item = get(row.profileId, row.name);
            mergeInto(item, {
                tournaments: Number(row.tournaments) || 0,
                matches: (Number(row.wins) || 0) + (Number(row.losses) || 0),
                wins: Number(row.wins) || 0,
                losses: Number(row.losses) || 0,
                groupAdvances: Number(row.groupAdvances) || 0,
                groupExits: Number(row.groupExits) || 0,
                stages: row.stages || {}, placements: row.placements || {}
            });
        });
        const profiles = new Map(P.data.profiles.map(p => [p.id, p]));
        return [...aggregate.values()].map(item => {
            const profile = profiles.get(item.profileId);
            item.nickname = profile?.nickname || item.name || 'Nieznany gracz';
            item.winRate = item.matches ? (item.wins / item.matches) * 100 : 0;
            item.titles = item.placements[1] || 0;
            item.podiums = (item.placements[1] || 0) + (item.placements[2] || 0) + (item.placements[3] || 0);
            item.ratingScore = item.titles * 12 + (item.placements[2] || 0) * 8 + (item.placements[3] || 0) * 6 + (item.placements[4] || 0) * 3 + item.groupAdvances * 1.5 + item.wins * 0.25;
            return item;
        }).sort((a, b) => b.ratingScore - a.ratingScore || b.wins - a.wins || b.winRate - a.winRate || a.nickname.localeCompare(b.nickname, 'pl'));
    };

    A.rankForProfile = function (profileId) {
        const stats = A.getAllTimeStats();
        const idx = stats.findIndex(row => row.profileId === profileId);
        return idx >= 0 ? idx + 1 : 10;
    };

    A.getCharacterUsage = function (snapshot) {
        const counts = new Map();
        const add = name => { if (name) counts.set(name, (counts.get(name) || 0) + 1); };
        const allMatches = [];
        (snapshot.groups || []).forEach(g => allMatches.push(...(g.matches?.length ? g.matches : (g.rounds || []).flatMap(r => r.matches || []))));
        allMatches.push(...(snapshot.playoffs || []));
        (snapshot.knockout?.rounds || []).forEach(r => allMatches.push(...(r.matches || [])));
        if (snapshot.knockout?.thirdPlaceMatch) allMatches.push(snapshot.knockout.thirdPlaceMatch);
        allMatches.forEach(match => {
            if (!match) return;
            const games = (match.games || []).filter(g => g.played);
            // Count individual games as soon as they are marked played, even while a BO series is still open.
            if (games.length) games.forEach(g => { add(g.p1Char); add(g.p2Char); });
            else if (match.played && match.p1Score != null && match.p2Score != null) { add(match.p1Char); add(match.p2Char); }
        });
        return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pl'));
    };

    A.archiveCurrent = function () {
        if (!requireAdmin('archiwizować turniej')) return;
        if (!confirm('Utworzyć niezmienną kopię bieżącego turnieju w archiwum?')) return;
        P.ensureCurrentTournamentProfiles();
        const duplicate = P.data.archives.find(a => a.sourceInstanceId && a.sourceInstanceId === tournament.instanceId);
        if (duplicate) { showToast('Ten turniej został już zarchiwizowany. Nie utworzono duplikatu.', 'warning'); return; }
        const snapshot = JSON.parse(JSON.stringify(tournament));
        // Archiwum nie potrzebuje haseł ani danych logowania do kont turniejowych.
        snapshot.players = (snapshot.players || []).map(({ password, login, ...safePlayer }) => safePlayer);
        const include = !!document.getElementById('archiveIncludeCurrent')?.checked;
        const b = tournament.branding || {};
        const item = {
            id: P.makeId('archive'), sourceInstanceId: tournament.instanceId, type: 'tournament',
            title: `${b.roman || ''} ${b.title || 'Turniej'} ${b.accent || ''}`.trim(),
            date: new Date().toISOString().slice(0, 10), gameId: tournament.activeGameId || 'tekken7',
            includeInAllTime: include, snapshot, createdAt: new Date().toISOString()
        };
        P.data.archives.unshift(item);
        P.data.profiles.forEach(profile => { if (profile.linkedAccountId && snapshot.players.some(player => player.id === profile.linkedAccountId)) profile.linkedAccountId = null; });
        P.save();
        A.renderAll();
        showToast(`Zarchiwizowano turniej. ${include ? 'Wyniki doliczono do tabeli wszechczasów.' : 'Wyniki nie są doliczane do tabeli wszechczasów.'}`, 'success');
    };

    A.toggleArchiveInclude = function (archiveId, include) {
        if (!requireAdmin('zmieniać uwzględnienie archiwum w tabeli wszechczasów')) return;
        const archive = P.data.archives.find(a => a.id === archiveId);
        if (!archive) return;
        archive.includeInAllTime = !!include;
        archive.updatedAt = new Date().toISOString();
        P.save();
        A.renderAll();
        if (P.Profiles?.renderDirectory) P.Profiles.renderDirectory();
    };

    A.deleteArchive = function (archiveId) {
        if (!requireAdmin('usuwać archiwum')) return;
        const archive = P.data.archives.find(a => a.id === archiveId);
        if (!archive || !confirm(`Usunąć z archiwum „${archive.title}”? Tej operacji nie można cofnąć.`)) return;
        P.data.archives = P.data.archives.filter(a => a.id !== archiveId);
        P.save();
        A.renderAll();
        showToast('Usunięto wpis z archiwum.', 'success');
    };

    A.addHistoricalRow = function () {
        const host = document.getElementById('historicalStatsRows');
        if (!host) return;
        const row = document.createElement('div');
        row.className = 'history-stat-row grid grid-cols-1 md:grid-cols-6 gap-2 p-3 rounded-lg bg-tekken-bg border border-tekken-cardBorder';
        row.innerHTML = `
            <label class="text-[10px] text-gray-400 font-bold uppercase md:col-span-2">Nick / profil
                <input data-field="name" required maxlength="40" placeholder="Nick uczestnika" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white">
            </label>
            <label class="text-[10px] text-gray-400 font-bold uppercase">Wygrane
                <input data-field="wins" type="number" min="0" value="0" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white">
            </label>
            <label class="text-[10px] text-gray-400 font-bold uppercase">Przegrane
                <input data-field="losses" type="number" min="0" value="0" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white">
            </label>
            <label class="text-[10px] text-gray-400 font-bold uppercase">Etap
                <select data-field="stage" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white">
                    <option value="groups">Faza grupowa</option><option value="knockout">Faza pucharowa</option><option value="round32">1/16 finału</option><option value="round16">1/8 finału</option><option value="quarterfinal">Ćwierćfinał</option><option value="semifinal">Półfinał</option><option value="final">Finał</option><option value="champion">Zwycięstwo</option>
                </select>
            </label>
            <div class="flex flex-wrap gap-2 items-end md:col-span-6">
                <label class="text-[10px] text-gray-400 flex items-center gap-2"><input data-field="groupAdvance" type="checkbox" class="accent-cyan-400"> Wyszedł z grupy</label>
                <label class="text-[10px] text-gray-400 flex items-center gap-2"><input data-field="groupExit" type="checkbox" class="accent-cyan-400"> Odpadł w grupie</label>
                <label class="text-[10px] text-gray-400 font-bold uppercase">Miejsce
                    <input data-field="place" type="number" min="1" max="999" placeholder="—" class="ml-1 w-16 bg-tekken-card border border-tekken-cardBorder rounded px-2 py-1 text-xs text-white">
                </label>
                <button type="button" class="ml-auto px-3 py-1 bg-rose-950 hover:bg-rose-800 border border-rose-800 rounded text-[10px] font-bold text-rose-200 uppercase" onclick="this.closest('.history-stat-row').remove()">Usuń wiersz</button>
            </div>`;
        host.appendChild(row);
    };

    A.saveHistoricalTournament = function (event) {
        if (event) event.preventDefault();
        if (!requireAdmin('zapisywać historyczne turnieje')) return;
        const title = document.getElementById('historicalTitle')?.value.trim();
        const date = document.getElementById('historicalDate')?.value || '';
        if (!title) { showToast('Podaj nazwę historycznego turnieju.', 'error'); return; }
        const rows = [...document.querySelectorAll('.history-stat-row')].map(row => {
            const value = field => row.querySelector(`[data-field="${field}"]`);
            const name = value('name')?.value.trim();
            if (!name) return null;
            const profile = P.findProfileByNickname(name) || P.createProfile({ nickname: name, historicalOnly: true });
            return {
                profileId: profile.id, name,
                wins: Math.max(0, Number(value('wins')?.value) || 0), losses: Math.max(0, Number(value('losses')?.value) || 0),
                stageReached: value('stage')?.value || 'groups', groupAdvance: !!value('groupAdvance')?.checked,
                groupExit: !!value('groupExit')?.checked, place: Math.max(0, Number(value('place')?.value) || 0)
            };
        }).filter(Boolean);
        if (!rows.length) { showToast('Dodaj przynajmniej jednego uczestnika ze statystykami.', 'error'); return; }
        const item = {
            id: P.makeId('history'), type: 'historical', title, date, gameId: document.getElementById('historicalGame')?.value || 'unknown',
            includeInAllTime: !!document.getElementById('historicalInclude')?.checked,
            manualStats: rows, createdAt: new Date().toISOString()
        };
        P.data.archives.unshift(item);
        P.save();
        document.getElementById('historicalTitle').value = '';
        document.getElementById('historicalStatsRows').innerHTML = '';
        A.addHistoricalRow();
        A.renderAll();
        showToast(`Dodano historyczny turniej z ${rows.length} uczestnikami.`, 'success');
    };

    A.downloadPlatformBackup = function () {
        if (!requireAdmin('eksportować profile i archiwum')) return;
        const blob = new Blob([JSON.stringify(P.data, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `tekken7_archiwum_profile_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
        showToast('Wyeksportowano profile, archiwa i tabelę wszechczasów.', 'success');
    };

    A.importPlatformBackup = function (event) {
        if (!requireAdmin('importować profile i archiwum')) return;
        const file = event?.target?.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(reader.result);
                if (!parsed || !Array.isArray(parsed.archives) || !Array.isArray(parsed.profiles)) throw new Error('Nieprawidłowa struktura');
                const incoming = P.normalize ? P.normalize(parsed) : parsed;
                const shouldReplace = confirm('Czy zastąpić całą bazę profili i archiwum danymi z pliku? Wybierz Anuluj, aby scalić wpisy.');
                if (shouldReplace) P.data = incoming;
                else P.mergeRemote(incoming);
                P.save(); A.renderAll();
                showToast('Zaimportowano bazę archiwum i profili.', 'success');
            } catch (error) { showToast('Nieprawidłowy plik archiwum JSON.', 'error'); }
            event.target.value = '';
        };
        reader.readAsText(file);
    };

    A.mount = function () {
        if (document.getElementById('sec-archive')) return;
        const nav = document.getElementById('navTabsOrg');
        const org = document.getElementById('mainOrganizerArea');
        if (!nav || !org) return;
        const tab = document.createElement('button');
        tab.id = 'tab-archive'; tab.type = 'button'; tab.className = 'px-4 py-2 font-teko text-xl uppercase text-gray-400 hover:text-white rounded-t-lg transition';
        tab.textContent = 'Archiwum i statystyki'; tab.onclick = () => switchTab('archive'); nav.appendChild(tab);
        const section = document.createElement('section');
        section.id = 'sec-archive'; section.className = 'hidden space-y-6';
        section.innerHTML = `
            <div class="flex flex-wrap items-end justify-between gap-3">
                <div><h2 class="font-teko text-3xl text-white uppercase">Archiwum turniejów i tabela wszechczasów</h2><p class="text-xs text-gray-400">Trwała baza niezależna od resetu bieżącego turnieju.</p></div>
                <div class="flex flex-wrap gap-2"><button type="button" onclick="TekkenPlatform.Archive.downloadPlatformBackup()" class="px-3 py-2 bg-gray-800 border border-gray-600 rounded text-xs font-bold uppercase text-white">Eksportuj bazę archiwum</button><label class="px-3 py-2 bg-gray-800 border border-gray-600 rounded text-xs font-bold uppercase text-white cursor-pointer">Importuj bazę archiwum<input type="file" accept=".json,application/json" class="hidden" onchange="TekkenPlatform.Archive.importPlatformBackup(event)"></label></div>
            </div>
            <div class="bg-tekken-card border border-tekken-gold/40 rounded-xl p-5 space-y-3">
                <h3 class="font-teko text-2xl text-tekken-gold uppercase">Archiwizacja bieżącego turnieju</h3>
                <p class="text-xs text-gray-300">Utworzy kopię aktualnych wyników i uczestników. Hasła kont nie są kopiowane do archiwum.</p>
                <div class="flex flex-wrap items-center justify-between gap-3"><label class="flex items-center gap-2 text-xs font-bold text-gray-200"><input id="archiveIncludeCurrent" type="checkbox" checked class="accent-cyan-400"> Automatycznie dolicz osiągnięcia i wygrane do statystyk wszechczasów</label><button type="button" onclick="TekkenPlatform.Archive.archiveCurrent()" class="px-5 py-2 tekken-btn-gold rounded text-xs font-bold uppercase text-black">Zarchiwizuj turniej</button></div>
            </div>
            <div class="bg-tekken-card border border-tekken-cyan/30 rounded-xl p-5 space-y-4">
                <div><h3 class="font-teko text-2xl text-tekken-cyan uppercase">Tabela wszechczasów</h3><p class="text-[10px] text-gray-400">Ranking: tytuły i miejsca na podium, następnie awanse, wygrane i procent zwycięstw.</p></div>
                <div id="allTimeTableContainer" class="overflow-x-auto"></div>
            </div>
            <div class="bg-tekken-card border border-tekken-cyan/30 rounded-xl p-5 space-y-4">
                <div><h3 class="font-teko text-2xl text-tekken-cyan uppercase">Ręczne statystyki wszechczasów — bez przypisywania do turnieju</h3><p class="text-[10px] text-gray-400">Dodaj łączny dorobek zawodnika. Możesz wskazać istniejący profil albo utworzyć nowy; wpis nie tworzy archiwalnego turnieju.</p></div>
                <form onsubmit="TekkenPlatform.Archive.saveManualAggregate(event)" class="space-y-3">
                    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <label class="text-[10px] text-gray-400 font-bold uppercase md:col-span-1">Nick / nazwa profilu<input id="manualAggregateName" maxlength="60" required class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white" placeholder="Nick gracza"></label>
                        <label class="text-[10px] text-gray-400 font-bold uppercase">Liczba turniejów<input id="manualAggregateTournaments" type="number" min="0" max="10000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label>
                        <label class="text-[10px] text-gray-400 font-bold uppercase">Wygrane mecze<input id="manualAggregateWins" type="number" min="0" max="100000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label>
                        <label class="text-[10px] text-gray-400 font-bold uppercase">Przegrane mecze<input id="manualAggregateLosses" type="number" min="0" max="100000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label>
                        <label class="text-[10px] text-gray-400 font-bold uppercase">Wyjścia z grupy<input id="manualAggregateGroupAdvances" type="number" min="0" max="10000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label>
                        <label class="text-[10px] text-gray-400 font-bold uppercase">Odpadnięcia w grupie<input id="manualAggregateGroupExits" type="number" min="0" max="10000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label>
                    </div>
                    <div class="border-t border-tekken-cardBorder pt-3"><div class="text-[10px] font-bold text-tekken-gold uppercase mb-2">Ile razy osiągnięto dany etap</div><div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">${[['round32','1/16'],['round16','1/8'],['quarterfinal','Ćwierćfinał'],['semifinal','Półfinał'],['final','Finał'],['champion','Mistrz'],['groups','Faza grupowa']].map(([key,label])=>`<label class="text-[9px] text-gray-400 font-bold uppercase">${label}<input id="manualStage_${key}" type="number" min="0" max="10000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white"></label>`).join('')}</div></div>
                    <div class="border-t border-tekken-cardBorder pt-3"><div class="text-[10px] font-bold text-tekken-gold uppercase mb-2">Ile razy zajęto dane miejsce</div><div class="grid grid-cols-2 sm:grid-cols-4 gap-2">${[1,2,3,4].map(n=>`<label class="text-[9px] text-gray-400 font-bold uppercase">${n}. miejsce<input id="manualPlace_${n}" type="number" min="0" max="10000" value="0" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white"></label>`).join('')}</div></div>
                    <div class="flex justify-end"><button type="submit" class="px-5 py-2 tekken-btn-cyan rounded text-xs font-bold uppercase text-black">Zapisz statystyki gracza</button></div>
                </form>
                <div><h4 class="font-teko text-xl text-white uppercase">Wprowadzone ręczne bilanse</h4><div id="manualAggregateList" class="space-y-2"></div></div>
            </div>
            <div class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-5 space-y-4">
                <div><h3 class="font-teko text-2xl text-white uppercase">Archiwum turniejów</h3><p class="text-[10px] text-gray-400">Wpis może być włączany lub wyłączany z obliczeń bez usuwania danych.</p></div>
                <div id="archiveListContainer" class="space-y-3"></div>
            </div>
            <div class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-5 space-y-4">
                <div><h3 class="font-teko text-2xl text-tekken-gold uppercase">Dodaj dawny turniej i ręczne statystyki</h3><p class="text-[10px] text-gray-400">Wprowadź osobno wygrane, przegrane, wyjście z grupy, etap i miejsce każdego uczestnika.</p></div>
                <form onsubmit="TekkenPlatform.Archive.saveHistoricalTournament(event)" class="space-y-4">
                    <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <label class="text-[10px] font-bold text-gray-400 uppercase">Nazwa turnieju<input id="historicalTitle" required class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white" placeholder="Np. XII Turniej Tekken 7"></label>
                        <label class="text-[10px] font-bold text-gray-400 uppercase">Data<input id="historicalDate" type="date" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"></label>
                        <label class="text-[10px] font-bold text-gray-400 uppercase">Gra<input id="historicalGame" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white" value="Tekken 7"></label>
                    </div>
                    <div id="historicalStatsRows" class="space-y-2"></div>
                    <div class="flex flex-wrap items-center justify-between gap-3"><button type="button" onclick="TekkenPlatform.Archive.addHistoricalRow()" class="px-3 py-2 bg-gray-800 border border-gray-600 rounded text-xs font-bold text-white uppercase">+ Dodaj uczestnika</button><label class="text-xs font-bold text-gray-200 flex items-center gap-2"><input id="historicalInclude" type="checkbox" checked class="accent-cyan-400"> Dolicz te statystyki do tabeli wszechczasów</label><button type="submit" class="px-5 py-2 tekken-btn-cyan rounded text-xs font-bold uppercase text-black">Zapisz historyczny turniej</button></div>
                </form>
            </div>
            <div class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-5 space-y-3"><h3 class="font-teko text-2xl text-tekken-cyan uppercase">Najczęściej wybierane postacie w bieżącym turnieju</h3><div id="organizerCharacterUsage" class="grid grid-cols-1 md:grid-cols-2 gap-2"></div></div>
            <div class="bg-amber-950/30 border border-amber-700/50 rounded-xl p-4 text-[11px] text-amber-100"><strong>Uwaga dotycząca prywatności:</strong> bieżące konta graczy w dotychczasowej aplikacji są przechowywane we własnym systemie logowania. Wiadomości prywatne i dane osobowe wymagają dodatkowych reguł Firebase oraz uwierzytelniania użytkowników po stronie serwera, aby nie dało się ich odczytać bezpośrednio z bazy. Interfejs ogranicza widoczność, ale sam nie zastępuje reguł dostępu Firebase.</div>
        `;
        org.appendChild(section);
        A.addHistoricalRow();
    };

    A.saveManualAggregate = function (event) {
        event.preventDefault();
        if (!requireAdmin('edytować ręczne statystyki wszechczasów')) return;
        const name = String(document.getElementById('manualAggregateName')?.value || '').trim();
        if (!name) { showToast('Podaj nick gracza.', 'error'); return; }
        let profile = P.findProfileByNickname(name);
        if (!profile) profile = P.createProfile({ nickname: name, linkedAccountId: null, legacyImported: true, forceNew: true });
        const read = id => Math.max(0, Math.min(100000, Number(document.getElementById(id)?.value) || 0));
        const stages = {}; ['round32','round16','quarterfinal','semifinal','final','champion','groups'].forEach(k => { const v=read(`manualStage_${k}`); if(v) stages[k]=v; });
        const placements = {}; [1,2,3,4].forEach(k => { const v=read(`manualPlace_${k}`); if(v) placements[k]=v; });
        const row = {
            id: profile.id, profileId: profile.id, name: profile.nickname,
            tournaments: read('manualAggregateTournaments'), wins: read('manualAggregateWins'), losses: read('manualAggregateLosses'),
            groupAdvances: read('manualAggregateGroupAdvances'), groupExits: read('manualAggregateGroupExits'), stages, placements,
            updatedAt: new Date().toISOString()
        };
        const ix = (P.data.manualStats || []).findIndex(x => x.profileId === profile.id);
        if (ix >= 0) P.data.manualStats[ix] = row; else P.data.manualStats.push(row);
        P.save(); A.renderAll();
        showToast(`Zapisano ręczne statystyki profilu ${profile.nickname}.`, 'success');
    };

    A.deleteManualAggregate = function (profileId) {
        if (!requireAdmin('usuwać ręczne statystyki wszechczasów')) return;
        const row = (P.data.manualStats || []).find(x => x.profileId === profileId);
        if (!row || !confirm(`Usunąć ręczny bilans ${row.name}? Profil i dane z archiwalnych turniejów pozostaną.`)) return;
        P.data.manualStats = P.data.manualStats.filter(x => x.profileId !== profileId);
        P.save(); A.renderAll();
    };

    A.renderManualAggregateList = function () {
        const host = document.getElementById('manualAggregateList');
        if (!host) return;
        const rows = P.data.manualStats || [];
        host.innerHTML = rows.length ? rows.map(row => `<article class="flex flex-wrap items-center justify-between gap-2 bg-tekken-bg border border-tekken-cardBorder rounded-lg p-3"><div><strong class="text-xs text-white">${esc(row.name)}</strong><div class="text-[9px] text-gray-400">${row.tournaments||0} turniejów • ${row.wins||0}W-${row.losses||0}P • awanse z grup: ${row.groupAdvances||0}</div></div><button type="button" onclick="TekkenPlatform.Archive.deleteManualAggregate('${row.profileId}')" class="px-3 py-1.5 bg-rose-950 border border-rose-800 rounded text-[9px] font-bold text-rose-200 uppercase">Usuń bilans</button></article>`).join('') : '<div class="text-xs text-gray-500">Nie dodano jeszcze ręcznych bilansów.</div>';
    };

    A.renderAllTimeTable = function () {
        const host = document.getElementById('allTimeTableContainer');
        if (!host) return;
        const rows = A.getAllTimeStats();
        if (!rows.length) { host.innerHTML = '<div class="text-xs text-gray-500 py-5 text-center">Brak danych w tabeli wszechczasów. Zarchiwizuj turniej albo dodaj statystyki historyczne.</div>'; return; }
        host.innerHTML = `<table class="w-full min-w-[1320px] text-left text-xs font-rajdhani"><thead class="text-gray-400 uppercase border-b border-tekken-cardBorder"><tr><th class="p-2">#</th><th class="p-2">Gracz</th><th class="p-2 text-center">Turnieje</th><th class="p-2 text-center">Mecze</th><th class="p-2 text-center">W</th><th class="p-2 text-center">P</th><th class="p-2 text-center">Win %</th><th class="p-2 text-center">Wyjścia z grupy</th><th class="p-2 text-center">1/16</th><th class="p-2 text-center">1/8</th><th class="p-2 text-center">Ćwierćfinały</th><th class="p-2 text-center">Półfinały</th><th class="p-2 text-center">Finały</th><th class="p-2 text-center">Mistrz</th><th class="p-2 text-center">1.</th><th class="p-2 text-center">2.</th><th class="p-2 text-center">3.</th></tr></thead><tbody class="divide-y divide-tekken-cardBorder">${rows.map((r, i) => `<tr><td class="p-2 text-tekken-gold font-teko text-lg">${i + 1}</td><td class="p-2 font-bold text-white">${esc(r.nickname)}</td><td class="p-2 text-center">${r.tournaments}</td><td class="p-2 text-center">${r.matches}</td><td class="p-2 text-center text-emerald-400 font-bold">${r.wins}</td><td class="p-2 text-center text-rose-400 font-bold">${r.losses}</td><td class="p-2 text-center font-bold">${r.winRate.toFixed(1)}%</td><td class="p-2 text-center">${r.groupAdvances} / ${r.groupAdvances + r.groupExits}</td><td class="p-2 text-center">${r.stages.round32 || 0}</td><td class="p-2 text-center">${r.stages.round16 || 0}</td><td class="p-2 text-center">${r.stages.quarterfinal || 0}</td><td class="p-2 text-center">${r.stages.semifinal || 0}</td><td class="p-2 text-center">${r.stages.final || 0}</td><td class="p-2 text-center text-tekken-gold">${r.stages.champion || 0}</td><td class="p-2 text-center text-tekken-gold">${r.placements[1] || 0}</td><td class="p-2 text-center">${r.placements[2] || 0}</td><td class="p-2 text-center">${r.placements[3] || 0}</td></tr>`).join('')}</tbody></table>`;
    };

    A.renderArchiveList = function () {
        const host = document.getElementById('archiveListContainer');
        if (!host) return;
        const list = P.data.archives || [];
        if (!list.length) { host.innerHTML = '<div class="text-xs text-gray-500 text-center py-4">Archiwum jest puste.</div>'; return; }
        host.innerHTML = list.map(item => {
            const included = item.includeInAllTime !== false;
            const count = item.type === 'historical' ? (item.manualStats || []).length : (item.snapshot?.players || []).filter(p => p.status !== 'pending').length;
            return `<article class="bg-tekken-bg border border-tekken-cardBorder rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"><div class="min-w-0 flex-1"><div class="font-bold text-white">${esc(item.title)}</div><div class="text-[10px] text-gray-400 mt-1">${esc(item.date || '')} • ${item.type === 'historical' ? 'Ręczne statystyki historyczne' : 'Archiwum turnieju'} • ${count} uczestników</div></div><div class="flex flex-wrap items-center gap-3"><label class="text-[10px] text-gray-300 flex items-center gap-2"><input type="checkbox" ${included ? 'checked' : ''} onchange="TekkenPlatform.Archive.toggleArchiveInclude('${item.id}',this.checked)" class="accent-cyan-400"> Doliczaj do wszechczasów</label><button type="button" onclick="TekkenPlatform.Archive.showArchiveDetails('${item.id}')" class="px-3 py-1.5 bg-gray-800 border border-gray-600 rounded text-[10px] font-bold text-white uppercase">Szczegóły</button><button type="button" onclick="TekkenPlatform.Archive.deleteArchive('${item.id}')" class="px-3 py-1.5 bg-rose-950 border border-rose-800 rounded text-[10px] font-bold text-rose-200 uppercase">Usuń</button></div></article>`;
        }).join('');
    };

    A.showArchiveDetails = function (archiveId) {
        const item = P.data.archives.find(a => a.id === archiveId);
        if (!item) return;
        let details;
        if (item.type === 'historical') {
            details = (item.manualStats || []).map(row => `${row.name}: ${row.wins}W-${row.losses}P, etap ${row.stageReached}, miejsce ${row.place || '—'}`).join('\n');
        } else {
            const rows = computeTournamentStats(item.snapshot || {});
            details = rows.map(row => `${row.name}: ${row.wins}W-${row.losses}P, miejsce ${Object.keys(row.placements)[0] || '—'}`).join('\n');
        }
        alert(`${item.title}\n${item.date || ''}\n\n${details || 'Brak szczegółów.'}`);
    };

    A.renderCharacterUsage = function () {
        const hosts = [document.getElementById('organizerCharacterUsage'), document.getElementById('playerCharacterUsage')].filter(Boolean);
        const source = typeof tournament !== 'undefined' ? A.getCharacterUsage(tournament) : [];
        hosts.forEach(host => {
            if (!source.length) { host.innerHTML = '<div class="text-xs text-gray-500">Brak zatwierdzonych wyborów postaci.</div>'; return; }
            const max = source[0].count || 1;
            host.innerHTML = source.slice(0, 15).map((row, idx) => `<div class="flex items-center gap-2 bg-tekken-bg border border-tekken-cardBorder rounded-lg px-3 py-2"><span class="w-5 text-xs text-tekken-gold font-bold">${idx + 1}.</span><span class="w-32 truncate text-xs text-white font-bold">${esc(row.name)}</span><div class="flex-1 h-2 rounded-full bg-gray-800 overflow-hidden"><div class="h-full rounded-full bg-tekken-cyan" style="width:${Math.max(3, row.count / max * 100)}%"></div></div><span class="w-8 text-right text-xs text-tekken-cyan font-bold">${row.count}</span></div>`).join('');
        });
    };

    A.renderAll = function () {
        A.renderAllTimeTable(); A.renderArchiveList(); A.renderCharacterUsage(); A.renderManualAggregateList();
    };

    A.mount();
})();
