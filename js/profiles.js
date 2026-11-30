/* Player identity profiles, registration extension, public directory and private-message UX. */
(function () {
    'use strict';
    const P = window.TekkenPlatform = window.TekkenPlatform || {};
    const U = P.Profiles = {};
    const esc = P.escapeHTML;
    const genders = [
        'Kobieta', 'Mężczyzna', 'Osoba niebinarna', 'Agender', 'Bigender', 'Genderfluid',
        'Genderqueer', 'Demigirl', 'Demiboy', 'Androgyniczna', 'Inna / własna odpowiedź', 'Wolę nie podawać'
    ];

    function getProfileId(player) { return player?.profileId || P.findProfileByNickname(player?.name)?.id || null; }
    function currentProfile() { return P.getCurrentProfile(); }
    function allTimeForProfile(profileId) { return P.Archive?.getAllTimeStats?.().find(row => row.profileId === profileId) || null; }
    function canShowPersonal(profile, viewerIsAdmin) { return viewerIsAdmin || profile.realNameVisibility === 'everyone'; }

    U.mount = function () {
        const registerForm = document.getElementById('formRegister');
        if (registerForm && !document.getElementById('regIdentityFields')) {
            const anchor = document.getElementById('regFirstTime')?.closest('div');
            if (anchor) anchor.insertAdjacentHTML('afterend', `
                <div id="regIdentityFields" class="space-y-3 border-t border-tekken-cardBorder pt-3">
                    <div class="text-[10px] text-tekken-cyan font-bold uppercase tracking-wider">Dane profilu gracza</div>
                    <div class="grid grid-cols-2 gap-2">
                        <label class="block text-xs text-gray-400 font-bold uppercase">Imię<input id="regFirstName" required maxlength="40" autocomplete="given-name" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white" placeholder="Imię"></label>
                        <label class="block text-xs text-gray-400 font-bold uppercase">Nazwisko<input id="regLastName" required maxlength="60" autocomplete="family-name" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white" placeholder="Nazwisko"></label>
                    </div>
                    <label class="block text-xs text-gray-400 font-bold uppercase">Widoczność imienia i nazwiska
                        <select id="regRealNameVisibility" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white"><option value="admins">Tylko administratorzy</option><option value="everyone">Wszyscy użytkownicy</option></select>
                    </label>
                    <label class="block text-xs text-gray-400 font-bold uppercase">Płeć
                        <select id="regGender" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white">${genders.map(g => `<option value="${esc(g)}" ${g === 'Wolę nie podawać' ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
                    </label>
                    <input id="regGenderCustom" maxlength="40" class="hidden w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white" placeholder="Wpisz własną odpowiedź">
                </div>
                <div id="regProfileLinkBox" class="hidden bg-tekken-bg border border-tekken-gold/40 rounded-lg p-3 space-y-2">
                    <div class="text-[10px] text-tekken-gold font-bold uppercase">Połącz konto z istniejącym profilem wszechczasów</div>
                    <input id="regProfileSearch" type="text" autocomplete="off" placeholder="Wyszukaj nick z archiwum..." class="w-full bg-tekken-card border border-tekken-cardBorder rounded px-3 py-2 text-sm text-white">
                    <input id="regLinkedProfileId" type="hidden">
                    <div id="regProfileSearchResults" class="space-y-1"></div>
                    <div id="regProfileSuggestion" class="text-[10px] text-gray-400">Wybierz profil, aby zobaczyć sugerowaną rangę.</div>
                </div>
            `);
            document.getElementById('regFirstTime')?.addEventListener('change', U.updateRegistrationFields);
            document.getElementById('regGender')?.addEventListener('change', () => {
                document.getElementById('regGenderCustom')?.classList.toggle('hidden', document.getElementById('regGender').value !== 'Inna / własna odpowiedź');
            });
            document.getElementById('regProfileSearch')?.addEventListener('input', U.renderProfileSearchResults);
        }
        // Honeypot and elapsed-time check are only supplementary client-side bot signals.
        if (registerForm && !document.getElementById('regWebsite')) {
            registerForm.insertAdjacentHTML('beforeend', `
                <div class="reg-honeypot" aria-hidden="true"><label>Nie wypełniaj tego pola<input id="regWebsite" name="website" type="text" tabindex="-1" autocomplete="off"></label></div>
                <input id="regFormOpenedAt" type="hidden" value="${Date.now()}">
            `);
        }
        const startField = document.getElementById('regFormOpenedAt');
        if (startField && !startField.value) startField.value = String(Date.now());

        const playerDashboard = document.getElementById('playerDashboardSection');
        if (playerDashboard) {
            const welcome = playerDashboard.firstElementChild;
            let accountMenu = document.getElementById('playerAccountMenu');
            if (!accountMenu) {
                accountMenu = document.createElement('details');
                accountMenu.id = 'playerAccountMenu';
                accountMenu.className = 'player-panel-details player-account-menu';
                accountMenu.innerHTML = `
                    <summary class="player-panel-summary"><span class="flex items-center gap-2"><i data-lucide="users" class="w-4 h-4 text-tekken-cyan"></i> Profil i społeczność</span><span class="flex items-center gap-2"><span id="playerUnreadBadge" class="hidden player-unread-badge">0</span><span class="text-[10px] text-gray-500">Konto, wiadomości i profile</span></span></summary>
                    <div id="playerAccountMenuContent" class="player-panel-content space-y-4"></div>`;
                if (welcome) welcome.insertAdjacentElement('afterend', accountMenu); else playerDashboard.prepend(accountMenu);
            }
            const menuContent = document.getElementById('playerAccountMenuContent');
            if (menuContent) {
                const passwordBox = document.getElementById('playerChangePasswordBox');
                if (passwordBox && passwordBox.parentElement !== menuContent) menuContent.appendChild(passwordBox);
                let social = document.getElementById('playerSocialPanel');
                if (!social) {
                    social = document.createElement('section');
                    social.id = 'playerSocialPanel'; social.className = 'bg-tekken-card border border-tekken-cyan/30 rounded-xl p-5 space-y-4 shadow-xl';
                    social.innerHTML = `
                        <div class="flex flex-wrap justify-between items-center gap-2"><div><h3 class="font-teko text-2xl text-tekken-cyan uppercase">Profil i społeczność</h3><p class="text-[10px] text-gray-400">Zarządzaj profilem, przeglądaj statystyki i koresponduj z graczami.</p></div><button type="button" onclick="TekkenPlatform.Profiles.toggleDirectory()" class="px-3 py-2 bg-gray-800 border border-gray-600 rounded text-xs font-bold uppercase text-white">Przeglądaj profile</button></div>
                        <div id="playerOwnProfileCard"></div>
                        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <div class="bg-tekken-bg border border-tekken-cardBorder rounded-xl p-4 space-y-3">
                                <h4 class="font-teko text-xl text-white uppercase">Wyślij prywatną wiadomość</h4>
                                <label class="block text-[10px] text-gray-400 font-bold uppercase">Odbiorca — wyszukaj profil<input id="privateRecipientSearch" autocomplete="off" oninput="TekkenPlatform.Profiles.renderRecipientResults()" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white" placeholder="Nick gracza"></label>
                                <input id="privateRecipientId" type="hidden"><div id="privateRecipientResults" class="space-y-1"></div>
                                <textarea id="privateMessageText" rows="3" maxlength="2000" class="w-full bg-tekken-card border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white" placeholder="Treść wiadomości (maks. 2000 znaków)"></textarea>
                                <button type="button" onclick="TekkenPlatform.Profiles.sendPrivateMessage()" class="px-4 py-2 tekken-btn-cyan rounded text-xs font-bold uppercase text-black">Wyślij wiadomość</button>
                            </div>
                            <div class="bg-tekken-bg border border-tekken-cardBorder rounded-xl p-4 space-y-3"><h4 class="font-teko text-xl text-white uppercase">Skrzynka wiadomości</h4><div class="flex gap-2"><button id="privateInboxTab" type="button" onclick="TekkenPlatform.Profiles.setMessageFolder('inbox')" class="px-3 py-1 bg-tekken-cyan text-black rounded text-[10px] font-bold uppercase">Odebrane</button><button id="privateOutboxTab" type="button" onclick="TekkenPlatform.Profiles.setMessageFolder('outbox')" class="px-3 py-1 bg-gray-800 text-gray-300 rounded text-[10px] font-bold uppercase">Wysłane</button></div><div id="privateMessagesList" class="space-y-2 max-h-80 overflow-y-auto"></div></div>
                        </div>
                        <div id="profileDirectory" class="hidden bg-tekken-bg border border-tekken-cardBorder rounded-xl p-4 space-y-3"><div class="flex items-center justify-between gap-2"><h4 class="font-teko text-xl text-tekken-gold uppercase">Profile graczy</h4><button type="button" onclick="TekkenPlatform.Profiles.toggleDirectory(false)" class="text-gray-400 hover:text-white text-xs">Zamknij</button></div><input id="profileDirectorySearch" oninput="TekkenPlatform.Profiles.renderDirectory()" class="w-full bg-tekken-card border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white" placeholder="Szukaj po nicku lub nazwisku (jeśli publiczne)"><div id="profileDirectoryList" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2"></div></div>
                    `;
                }
                if (social.parentElement !== menuContent) menuContent.appendChild(social);
            }
            const logged = document.getElementById('loggedPlayerNickname');
            if (logged) logged.title = 'Twój panel gracza';
            let paymentDetails = document.getElementById('playerPaymentDetails');
            if (!paymentDetails) {
                paymentDetails = document.createElement('details');
                paymentDetails.id = 'playerPaymentDetails';
                paymentDetails.className = 'player-panel-details player-payment-details';
                paymentDetails.open = true;
                paymentDetails.innerHTML = '<summary class="player-panel-summary"><span>Status zgłoszenia i płatność</span><span id="playerPaymentBadge" class="player-payment-badge">STATUS</span></summary><div class="player-panel-body player-panel-content space-y-3"></div>';
            }
            const paymentBody = paymentDetails.querySelector('.player-panel-body');
            let payment = document.getElementById('playerPaymentInfo');
            if (!payment) {
                payment = document.createElement('section');
                payment.id = 'playerPaymentInfo';
                payment.className = 'hidden bg-tekken-card border border-tekken-cardBorder rounded-xl p-4';
            }
            if (payment.parentElement !== paymentBody) paymentBody.appendChild(payment);
            const pendingNotice = document.getElementById('playerPendingNotice');
            if (pendingNotice && pendingNotice.parentElement !== paymentBody) paymentBody.appendChild(pendingNotice);
            U.organizeDashboard();
        }
    };

    U.organizeDashboard = function () {
        const root = document.getElementById('playerDashboardSection');
        const active = document.getElementById('playerActiveDashboard');
        if (!root || !active) return;

        const makeDetails = (id, label, node, open = true) => {
            if (!node) return null;
            let details = document.getElementById(id);
            if (!details) {
                details = document.createElement('details');
                details.id = id;
                details.className = 'player-panel-details';
                details.open = open;
                const summary = document.createElement('summary');
                summary.className = 'player-panel-summary';
                summary.textContent = label;
                const body = document.createElement('div');
                body.className = 'player-panel-body player-panel-content';
                details.append(summary, body);
                const parent = node.parentElement;
                if (parent) parent.insertBefore(details, node);
            }
            const body = details.querySelector('.player-panel-body');
            if (body && node.parentElement !== body) body.appendChild(node);
            return details;
        };

        const welcome = root.querySelector(':scope > .bg-tekken-card');
        const accountMenu = document.getElementById('playerAccountMenu');
        const finish = document.getElementById('playerEliminatedSection');
        const finishDetails = makeDetails('playerFinishPanel', 'Podziękowanie i ankieta', finish, true);
        if (finishDetails) finishDetails.classList.toggle('hidden', !!finish?.classList.contains('hidden'));

        // Wiadomości organizatora celowo nie są opakowane w <details> i pozostają zawsze widoczne.
        const announcements = document.getElementById('playerAnnouncements');
        const paymentDetails = document.getElementById('playerPaymentDetails');
        const pendingNotice = document.getElementById('playerPendingNotice');
        const paymentInfo = document.getElementById('playerPaymentInfo');
        if (paymentDetails) {
            const body = paymentDetails.querySelector('.player-panel-body');
            if (body) {
                if (paymentInfo && paymentInfo.parentElement !== body) body.appendChild(paymentInfo);
                if (pendingNotice && pendingNotice.parentElement !== body) body.appendChild(pendingNotice);
            }
        }

        const instructions = document.getElementById('playerInstructionsPanel');
        const instructionsDetails = makeDetails('playerInstructionsDetails', 'Instrukcja', instructions, true);
        const pool = document.getElementById('playerCharacterPoolPanel');
        const poolDetails = makeDetails('playerCharacterPoolDetails', 'Pula postaci', pool, true);

        let current = document.getElementById('playerCurrentTournamentDetails');
        if (!current) {
            const matches = document.getElementById('playerMatchesList')?.closest('.grid');
            const groups = document.getElementById('playerAllGroupsContainer')?.closest('.space-y-6');
            if (matches && groups) {
                current = document.createElement('details');
                current.id = 'playerCurrentTournamentDetails';
                current.className = 'player-panel-details';
                current.open = true;
                current.innerHTML = '<summary class="player-panel-summary">Wszystko o bieżącym turnieju</summary><div class="player-panel-body player-panel-content space-y-4"></div>';
                const body = current.querySelector('.player-panel-body');
                body.append(matches, groups);
            }
        }

        const usage = document.getElementById('playerCharacterUsageCard');
        const usageDetails = usage ? makeDetails('playerCharacterUsageDetails', 'Statystyka użycia postaci', usage, false) : document.getElementById('playerCharacterUsageDetails');
        let history = document.getElementById('playerHistoryDetails');
        if (!history) {
            history = document.createElement('details');
            history.id = 'playerHistoryDetails';
            history.className = 'player-panel-details';
            history.open = false;
            history.innerHTML = '<summary class="player-panel-summary">Tabela wszechczasów i poprzednie turnieje</summary><div class="player-panel-body player-panel-content space-y-4"><section class="bg-tekken-card border border-tekken-gold/30 rounded-xl p-4 space-y-3"><h3 class="font-teko text-xl text-tekken-gold uppercase">Twoja pozycja w tabeli wszechczasów</h3><div id="playerAllTimeStats"></div></section><section class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-4 space-y-3"><h3 class="font-teko text-xl text-white uppercase">Poprzednie turnieje</h3><div id="playerPreviousTournaments" class="space-y-2"></div></section></div>';
        }

        // Ustalona kolejność: podziękowanie → ogłoszenia → status/płatność → instrukcja → pula → turniej → użycie postaci → archiwum.
        if (welcome && accountMenu && accountMenu.parentElement !== root) root.insertBefore(accountMenu, welcome.nextSibling);
        if (finishDetails) root.appendChild(finishDetails);
        if (announcements) root.appendChild(announcements);
        if (paymentDetails) root.appendChild(paymentDetails);
        if (instructionsDetails) active.appendChild(instructionsDetails);
        if (poolDetails) active.appendChild(poolDetails);
        if (current) active.appendChild(current);
        if (usageDetails) active.appendChild(usageDetails);
        if (history) active.appendChild(history);
        root.appendChild(active);

        U.renderPlayerHistory();
    };

    U.updateRegistrationFields = function () {
        const isFirst = document.getElementById('regFirstTime')?.value === 'yes';
        document.getElementById('regProfileLinkBox')?.classList.toggle('hidden', isFirst);
        if (isFirst) {
            const id = document.getElementById('regLinkedProfileId'); if (id) id.value = '';
            const results = document.getElementById('regProfileSearchResults'); if (results) results.innerHTML = '';
            const suggestion = document.getElementById('regProfileSuggestion'); if (suggestion) suggestion.textContent = 'Debiutant rozpoczyna nową historię profilu.';
        } else {
            U.renderProfileSearchResults();
        }
    };

    U.renderProfileSearchResults = function () {
        const input = document.getElementById('regProfileSearch');
        const host = document.getElementById('regProfileSearchResults');
        if (!input || !host) return;
        const query = P.normalizeText(input.value);
        if (query.length < 2) { host.innerHTML = '<div class="text-[10px] text-gray-500">Wpisz co najmniej 2 znaki.</div>'; return; }
        const matches = P.data.profiles.filter(profile => {
            if (profile.linkedAccountId) return false;
            const publicRealName = profile.realNameVisibility === 'everyone' ? `${profile.firstName || ''} ${profile.lastName || ''}` : '';
            const full = `${profile.nickname || ''} ${(profile.aliases || []).join(' ')} ${publicRealName}`;
            return P.normalizeText(full).includes(query);
        }).slice(0, 8);
        if (!matches.length) { host.innerHTML = '<div class="text-[10px] text-gray-500">Nie znaleziono wolnego profilu. Sprawdź pisownię lub skontaktuj się z organizatorem.</div>'; return; }
        host.innerHTML = matches.map(profile => {
            const publicName = profile.realNameVisibility === 'everyone' ? `${profile.firstName || ''} ${profile.lastName || ''}`.trim() : '';
            return `<button type="button" onclick="TekkenPlatform.Profiles.selectRegistrationProfile('${profile.id}')" class="w-full text-left px-3 py-2 rounded border border-tekken-cardBorder hover:border-tekken-gold bg-tekken-card text-xs text-white"><strong>${esc(profile.nickname)}</strong><span class="block text-[9px] text-gray-500">${publicName ? esc(publicName) : 'Dane osobowe niedostępne w wyszukiwaniu publicznym'}</span></button>`;
        }).join('');
    };

    U.selectRegistrationProfile = function (profileId) {
        const profile = P.findProfile(profileId);
        if (!profile || profile.linkedAccountId) { showToast('Ten profil jest już połączony z innym kontem.', 'error'); return; }
        document.getElementById('regLinkedProfileId').value = profile.id;
        document.getElementById('regProfileSearch').value = profile.nickname;
        document.getElementById('regProfileSearchResults').innerHTML = `<div class="text-xs text-emerald-300 bg-emerald-950/30 rounded p-2">Połączono z profilem: <strong>${esc(profile.nickname)}</strong></div>`;
        const rank = P.Archive?.rankForProfile(profile.id) || 10;
        document.getElementById('regProfileSuggestion').innerHTML = `Sugerowana ranga z tabeli wszechczasów: <strong class="text-tekken-gold">${rank}</strong>. Organizator może ją zmienić.`;
    };

    U.handlePlayerRegister = function (event) {
        event.preventDefault();
        const honeypot = document.getElementById('regWebsite')?.value || '';
        const openedAt = Number(document.getElementById('regFormOpenedAt')?.value || 0);
        if (honeypot || !openedAt || Date.now() - openedAt < 2500) {
            showToast('Nie udało się zweryfikować formularza. Odśwież stronę i spróbuj ponownie.', 'error');
            return;
        }
        const registrationOpen = tournament.registrationOpen !== false;
        if (!registrationOpen) { showToast('Zapisy na turniej są obecnie zamknięte.', 'error'); return; }
        const login = document.getElementById('regLogin').value.trim();
        const name = document.getElementById('regName').value.trim();
        const password = document.getElementById('regPassword').value;
        const firstTime = document.getElementById('regFirstTime').value === 'yes';
        const firstName = document.getElementById('regFirstName')?.value.trim() || '';
        const lastName = document.getElementById('regLastName')?.value.trim() || '';
        const visibility = document.getElementById('regRealNameVisibility')?.value || 'admins';
        let gender = document.getElementById('regGender')?.value || 'Wolę nie podawać';
        if (gender === 'Inna / własna odpowiedź') gender = document.getElementById('regGenderCustom')?.value.trim() || gender;
        if (!login || !name || !password || !firstName || !lastName) { showToast('Uzupełnij login, nick, hasło, imię i nazwisko.', 'error'); return; }
        if (login.length > 15 || name.length > 15) { showToast('Login i nick nie mogą przekraczać 15 znaków.', 'error'); return; }
        if (tournament.players.some(p => P.normalizeText(p.login) === P.normalizeText(login) || P.normalizeText(p.name) === P.normalizeText(name))) { showToast('Login lub nick jest już zajęty w tym turnieju.', 'error'); return; }

        let profile = null;
        let rank = 0;
        if (firstTime) {
            const matchingProfile = P.findProfileByNickname(name);
            if (matchingProfile) {
                showToast('Istnieje już profil o takim nicku. Jeżeli to Twoja historia, wybierz „Nie, gram kolejny raz” i połącz konto z profilem. W przeciwnym razie użyj innego nicku.', 'error');
                return;
            }
            profile = P.createProfile({ nickname: name, firstName, lastName, realNameVisibility: visibility, gender, linkedAccountId: null, forceNew: true });
        } else {
            const profileId = document.getElementById('regLinkedProfileId')?.value;
            profile = P.findProfile(profileId);
            if (!profile || profile.linkedAccountId) { showToast('Wybierz wolny profil z tabeli wszechczasów, aby połączyć konto.', 'error'); return; }
            rank = P.Archive?.rankForProfile(profile.id) || 10;
            if (!profile.aliases.includes(name) && P.normalizeText(name) !== P.normalizeText(profile.nickname)) profile.aliases.push(name);
            profile.nickname = name;
            profile.firstName = firstName; profile.lastName = lastName; profile.realNameVisibility = visibility; profile.gender = gender;
        }
        const playerId = P.makeId('player');
        const player = {
            id: playerId, login, password, name, rank, suggestedRank: firstTime ? 0 : rank,
            rankSource: firstTime ? 'debut' : 'suggested', status: 'pending',
            manualGroup: tournament.groups?.[0]?.letter || 'A', firstTime, votedSurvey: false,
            profileId: profile.id, paymentStatus: 'unpaid', paymentNote: '', registrationAt: new Date().toISOString()
        };
        profile.linkedAccountId = playerId;
        tournament.players.push(player);
        P.save();
        saveAndSync();
        loggedPlayer = player;
        localStorage.setItem('loggedPlayerId', player.id);
        ['regLogin','regName','regPassword','regFirstName','regLastName','regProfileSearch','regGenderCustom'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        const linked = document.getElementById('regLinkedProfileId'); if (linked) linked.value = '';
        showToast('Zgłoszenie wysłane. Organizator potwierdzi płatność i zaakceptuje udział.', 'success');
        renderApp(); U.renderPlayerPanel();
    };

    U.renderPendingApplications = function () {
        const host = document.getElementById('pendingPlayersList');
        const count = document.getElementById('pendingCount');
        if (!host) return;
        const pending = (tournament.players || []).map((p, index) => ({ p, index })).filter(x => x.p.status === 'pending');
        if (count) count.textContent = pending.length;
        if (!pending.length) { host.innerHTML = '<div class="col-span-full text-center py-4 text-gray-500 font-rajdhani">Brak nowych zgłoszeń graczy.</div>'; return; }
        const groupOptions = (tournament.groups || []).map(g => `<option value="${esc(g.letter || g.name)}">${esc(g.name)}</option>`).join('');
        host.innerHTML = pending.map(({ p, index }) => {
            const profile = P.findProfile(p.profileId);
            const paymentPaid = p.paymentStatus === 'paid';
            const suggestedRank = p.rankSource === 'suggested' ? ' • sugerowana' : '';
            const personal = profile ? `${profile.firstName || ''} ${profile.lastName || ''}`.trim() : '';
            const gender = profile?.gender || '';
            return `<div class="bg-tekken-card border ${paymentPaid ? 'border-emerald-700/70' : 'border-tekken-gold/40'} p-3 rounded-lg flex flex-col gap-2">
                <div class="flex justify-between items-start gap-2"><div class="min-w-0"><strong class="text-white block truncate">${esc(p.name)}</strong><span class="text-[10px] text-gray-400">Login: ${esc(p.login)}</span>${personal ? `<div class="text-[10px] text-tekken-cyan">Dane: ${esc(personal)} ${p.firstTime ? '(nowy profil)' : '(połączony profil)'}</div>` : ''}${gender ? `<div class="text-[10px] text-gray-500">${esc(gender)}</div>` : ''}</div><span class="text-[9px] px-2 py-1 rounded ${paymentPaid ? 'bg-emerald-950 text-emerald-300' : 'bg-amber-950 text-amber-200'}">${paymentPaid ? 'PŁATNOŚĆ POTWIERDZONA' : 'OCZEKUJE NA PŁATNOŚĆ'}</span></div>
                <div class="grid grid-cols-2 gap-2"><label class="text-[10px] text-gray-400 font-bold uppercase">Ranga${suggestedRank}<input id="pendingRank_${index}" type="number" min="0" value="${Number(p.rank) || 0}" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-tekken-gold"></label><label class="text-[10px] text-gray-400 font-bold uppercase">Grupa${tournament.groups?.length ? '' : ' (przy tworzeniu)' }<select id="pendingGroup_${index}" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-white">${groupOptions ? groupOptions.replace(`value="${esc(p.manualGroup || '')}"`, `value="${esc(p.manualGroup || '')}" selected`) : '<option value="A">A</option>'}</select></label></div>
                <div class="rounded-lg border border-tekken-cardBorder p-2 space-y-1"><label class="block text-[9px] text-gray-400 font-bold uppercase">Notatka o płatności (widoczna dla gracza)<input id="playerPaymentNote_${p.id}" maxlength="180" value="${esc(p.paymentNote || '')}" placeholder="Np. gotówka przy wejściu / przelew" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-white"></label><button type="button" onclick="TekkenPlatform.Profiles.savePlayerPayment('${p.id}')" class="px-3 py-1.5 bg-gray-800 border border-tekken-cyan/40 text-tekken-cyan rounded text-[9px] font-bold uppercase">Zapisz notatkę płatności</button></div>
                <div class="flex flex-wrap gap-2"><button type="button" onclick="TekkenPlatform.Profiles.confirmPayment('${p.id}')" class="flex-1 px-2 py-2 ${paymentPaid ? 'bg-gray-700' : 'bg-emerald-700 hover:bg-emerald-600'} text-white rounded text-[10px] font-bold uppercase">${paymentPaid ? 'Płatność potwierdzona' : 'Potwierdź płatność'}</button><button type="button" ${paymentPaid ? '' : 'disabled'} onclick="approvePlayer(${index})" class="flex-1 px-2 py-2 ${paymentPaid ? 'bg-tekken-cyan text-black' : 'bg-gray-800 text-gray-500 cursor-not-allowed'} rounded text-[10px] font-bold uppercase">Akceptuj zgłoszenie</button></div>
            </div>`;
        }).join('');
    };

    U.savePlayerPayment = function (playerId) {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) { showToast('Tylko zalogowany organizator może zmieniać informacje o płatności.', 'error'); return; }
        const player = tournament.players.find(p => p.id === playerId);
        if (!player) return;
        const note = document.getElementById(`playerPaymentNote_${playerId}`)?.value.trim() ?? player.paymentNote ?? '';
        player.paymentNote = note.slice(0, 180);
        player.paymentUpdatedAt = new Date().toISOString();
        P.save(); saveAndSync(); U.renderPendingApplications();
        if (typeof renderSetup === 'function') renderSetup();
        U.renderPlayerPaymentInfo();
        showToast(`Zapisano notatkę o płatności dla ${player.name}.`, 'success');
    };

    U.updatePlayerPayment = function (playerId) {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) { showToast('Tylko zalogowany organizator może zmieniać informacje o płatności.', 'error'); return; }
        const player = tournament.players.find(p => p.id === playerId);
        if (!player) return;
        const status = document.getElementById(`playerPaymentStatus_${playerId}`)?.value;
        const note = document.getElementById(`playerPaymentNote_${playerId}`)?.value || '';
        player.paymentStatus = status === 'paid' ? 'paid' : 'unpaid';
        player.paymentNote = String(note).trim().slice(0, 180);
        player.paymentUpdatedAt = new Date().toISOString();
        if (player.paymentStatus === 'paid') player.paymentConfirmedAt = player.paymentConfirmedAt || new Date().toISOString();
        else player.paymentConfirmedAt = null;
        P.save(); saveAndSync(); U.renderPendingApplications(); U.renderPlayerPaymentInfo();
        showToast(`Zaktualizowano informacje o płatności: ${player.name}.`, 'success');
    };

    U.renderPlayerPaymentInfo = function () {
        const host = document.getElementById('playerPaymentInfo');
        if (!host || !loggedPlayer) { if (host) host.classList.add('hidden'); return; }
        const player = tournament.players.find(p => p.id === loggedPlayer.id) || loggedPlayer;
        const paid = player.paymentStatus === 'paid';
        const pending = player.status === 'pending';
        host.classList.remove('hidden');
        const paymentBadge = document.getElementById('playerPaymentBadge');
        if (paymentBadge) {
            paymentBadge.textContent = paid ? 'OPŁACONO' : 'OCZEKUJE';
            paymentBadge.classList.toggle('is-paid', paid);
            paymentBadge.classList.toggle('is-unpaid', !paid);
        }
        const paymentDetails = document.getElementById('playerPaymentDetails');
        if (paymentDetails && pending) paymentDetails.open = true;
        host.innerHTML = `<div class="flex flex-wrap items-start justify-between gap-2"><div><div class="text-[9px] text-gray-500 font-bold uppercase">Informacja o płatności</div><div class="font-teko text-xl ${paid ? 'text-emerald-300' : 'text-amber-300'} uppercase">${paid ? 'Płatność potwierdzona' : 'Płatność niepotwierdzona'}</div><p class="text-xs text-gray-300 mt-1">${esc(player.paymentNote || (pending ? 'Organizator zaktualizuje status po otrzymaniu opłaty.' : 'Brak dodatkowej notatki od organizatora.'))}</p></div><span class="px-2 py-1 rounded text-[9px] font-bold ${paid ? 'bg-emerald-950 text-emerald-300' : 'bg-amber-950 text-amber-200'}">${paid ? 'OPŁACONO' : 'OCZEKUJE'}</span></div>`;
    };

    U.confirmPayment = function (playerId) {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) {
            showToast('Tylko zalogowany organizator może potwierdzić płatność.', 'error');
            return;
        }
        const player = tournament.players.find(p => p.id === playerId);
        if (!player) return;
        player.paymentStatus = 'paid'; player.paymentConfirmedAt = new Date().toISOString();
        P.save(); saveAndSync(); U.renderPendingApplications(); U.renderPlayerPaymentInfo();
        showToast(`Potwierdzono płatność gracza ${player.name}.`, 'success');
    };

    U.renderRegistrationControls = function () {
        const host = document.getElementById('registrationControls');
        if (!host) return;
        const open = tournament.registrationOpen !== false;
        host.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-3"><div><strong class="text-white text-sm">Zapisy na turniej</strong><p class="text-[10px] text-gray-400">Rejestracja może być otwarta także po rozpoczęciu fazy grupowej.</p></div><div class="flex items-center gap-2"><span class="text-[10px] font-bold ${open ? 'text-emerald-400' : 'text-rose-400'}">${open ? 'OTWARTE' : 'ZAMKNIĘTE'}</span><button type="button" onclick="TekkenPlatform.Profiles.setRegistrationOpen(${!open})" class="px-4 py-2 ${open ? 'bg-rose-900 hover:bg-rose-800' : 'bg-emerald-700 hover:bg-emerald-600'} rounded text-xs font-bold text-white uppercase">${open ? 'Zamknij zapisy' : 'Otwórz zapisy'}</button></div></div>`;
    };

    U.setRegistrationOpen = function (open) {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) { showToast('Tylko zalogowany organizator może zarządzać zapisami.', 'error'); return; }
        tournament.registrationOpen = !!open;
        P.data.settings.registrationOpen = !!open;
        P.save(); saveAndSync(); U.renderRegistrationControls();
        if (typeof updateRegistrationFormLockStatus === 'function') updateRegistrationFormLockStatus();
        showToast(`Zapisy ${open ? 'otwarte' : 'zamknięte'}.`, 'success');
    };

    U.attachPlayerToGroup = function (player, groupKey) {
        if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) { showToast('Tylko zalogowany organizator może dopisywać graczy do grup.', 'error'); return false; }
        if (!player || !Array.isArray(tournament.groups) || !tournament.groups.length) return false;
        if (tournament.status === 'knockout') {
            showToast('Gracz został zaakceptowany, ale faza pucharowa już trwa. Nie można dopisać go do zakończonych grup.', 'warning');
            return false;
        }
        const group = tournament.groups.find(g => g.letter === groupKey || g.name === groupKey);
        if (!group || (group.players || []).some(p => p.name === player.name)) return false;
        group.players.push({ name: player.name, rank: player.rank || 0, points: 0, wins: 0, losses: 0, roundsWon: 0, roundsLost: 0, diff: 0 });
        const maxGlobal = Math.max(0, ...(tournament.groups || []).flatMap(g => (g.matches || []).map(m => Number(m.globalNum) || 0)));
        const otherPlayers = group.players.filter(p => p.name !== player.name);
        const roundNum = Math.max(0, ...(group.rounds || []).map(r => Number(r.roundNum) || 0)) + 1;
        const newRound = { roundNum, matches: [], pausePlayer: null };
        otherPlayers.forEach((opponent, idx) => {
            const match = { p1: player.name, p2: opponent.name, p1Score: null, p2Score: null, p1Char: '', p2Char: '', played: false, status: 'red', submissions: {}, globalNum: maxGlobal + idx + 1 };
            newRound.matches.push(match); group.matches.push(match);
        });
        if (newRound.matches.length) group.rounds.push(newRound);
        player.assignedGroup = group.letter;
        if (typeof updateGroupStandings === 'function') updateGroupStandings();
        if (typeof renderGroups === 'function') renderGroups();
        return true;
    };

    U.renderPlayerPendingStatus = function () {
        const notice = document.getElementById('playerPendingNotice');
        if (!notice || !loggedPlayer || loggedPlayer.status !== 'pending') return;
        const paid = loggedPlayer.paymentStatus === 'paid';
        notice.querySelector('h3')?.replaceChildren(document.createTextNode(paid ? 'Płatność potwierdzona — oczekiwanie na akceptację' : 'Oczekiwanie na potwierdzenie płatności'));
        const paragraph = notice.querySelector('p');
        if (paragraph) paragraph.textContent = paid
            ? 'Organizator potwierdził płatność. Twoje zgłoszenie oczekuje na ostateczną akceptację udziału.'
            : 'Zgłoszenie zostało wysłane. Po zaksięgowaniu opłaty organizator potwierdzi płatność i zaakceptuje Twój udział.';
    };

    U.renderPlayerPanel = function () {
        U.mount();
        const profile = currentProfile();
        U.renderPlayerPaymentInfo();
        U.organizeDashboard();
        if (!profile || !loggedPlayer) return;
        const card = document.getElementById('playerOwnProfileCard');
        if (card) {
            const stat = allTimeForProfile(profile.id);
            const personal = canShowPersonal(profile, false);
            card.innerHTML = `<div class="flex flex-wrap justify-between gap-3"><div><div class="text-[9px] text-gray-500 uppercase font-bold">Twój profil archiwalny</div><div class="text-lg font-bold text-white">${esc(profile.nickname)}</div><div class="text-[10px] text-gray-400">${personal ? esc(`${profile.firstName || ''} ${profile.lastName || ''}`.trim()) : 'Dane osobowe widoczne tylko dla administratorów'} ${personal && profile.gender ? `• ${esc(profile.gender)}` : ''}</div></div><div class="text-right"><div class="text-[9px] text-gray-500 uppercase">Tabela wszechczasów</div><div class="text-2xl font-teko text-tekken-gold">${stat ? `${(P.Archive.getAllTimeStats().findIndex(s => s.profileId === profile.id) + 1)}. miejsce` : 'Brak rankingu'}</div><div class="text-[10px] text-gray-400">${stat ? `${stat.wins}W-${stat.losses}P • ${stat.winRate.toFixed(1)}% zwycięstw` : 'Rozpocznij zbieranie statystyk'}</div></div></div>
                <details class="mt-3 border-t border-tekken-cardBorder pt-3"><summary class="cursor-pointer text-[10px] text-tekken-cyan font-bold uppercase">Edytuj dane profilu i nick</summary><div class="grid grid-cols-1 md:grid-cols-2 gap-2 mt-3"><label class="text-[10px] text-gray-400 font-bold uppercase">Nick w turnieju<input id="playerNewNickname" maxlength="15" value="${esc(loggedPlayer.name)}" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white"></label><label class="text-[10px] text-gray-400 font-bold uppercase">Imię<input id="playerEditFirstName" maxlength="40" value="${esc(profile.firstName || '')}" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white"></label><label class="text-[10px] text-gray-400 font-bold uppercase">Nazwisko<input id="playerEditLastName" maxlength="60" value="${esc(profile.lastName || '')}" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white"></label><label class="text-[10px] text-gray-400 font-bold uppercase">Widoczność imienia i nazwiska<select id="playerEditNameVisibility" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white"><option value="admins" ${profile.realNameVisibility !== 'everyone' ? 'selected' : ''}>Tylko administratorzy</option><option value="everyone" ${profile.realNameVisibility === 'everyone' ? 'selected' : ''}>Wszyscy użytkownicy</option></select></label><label class="text-[10px] text-gray-400 font-bold uppercase">Płeć<select id="playerEditGender" class="mt-1 w-full bg-tekken-bg border border-tekken-cardBorder rounded px-3 py-2 text-xs text-white">${genders.map(g => `<option value="${esc(g)}" ${(profile.gender || 'Wolę nie podawać') === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></label></div><div class="flex flex-wrap gap-2 mt-3"><button type="button" onclick="TekkenPlatform.Profiles.renameCurrentPlayer()" class="px-4 py-2 bg-gray-800 border border-tekken-cyan/40 rounded text-[10px] font-bold text-tekken-cyan uppercase">Zapisz dane i nick</button><button type="button" onclick="togglePlayerPasswordForm()" class="px-4 py-2 bg-gray-800 border border-gray-600 rounded text-[10px] font-bold text-gray-200 uppercase">Zmień hasło</button></div></details>`;
        }
        U.renderMessages(); U.renderDirectory(); U.renderPlayerPendingStatus();
        U.updateUnreadBadge(); U.renderPlayerHistory(); U.enhancePlayerNameLinks();
    };

    U.renameCurrentPlayer = function () {
        if (!loggedPlayer) return;
        const input = document.getElementById('playerNewNickname');
        const newName = String(input?.value || '').trim();
        const oldName = loggedPlayer.name;
        if (!newName || newName.length > 15) { showToast('Nick musi mieć od 1 do 15 znaków.', 'error'); return; }
        const nameChanged = newName !== oldName;
        if (nameChanged && tournament.players.some(p => p.id !== loggedPlayer.id && P.normalizeText(p.name) === P.normalizeText(newName))) { showToast('Taki nick jest już zajęty w tym turnieju.', 'error'); return; }
        if (nameChanged) {
            const replaceInMatch = match => { if (!match) return; if (match.p1 === oldName) match.p1 = newName; if (match.p2 === oldName) match.p2 = newName; };
            tournament.players.forEach(p => { if (p.id === loggedPlayer.id) p.name = newName; });
            (tournament.groups || []).forEach(group => {
                (group.players || []).forEach(p => { if (p.name === oldName) p.name = newName; });
                (group.matches || []).forEach(replaceInMatch); (group.rounds || []).forEach(r => (r.matches || []).forEach(replaceInMatch));
                (group.rounds || []).forEach(r => { if (r.pausePlayer === oldName) r.pausePlayer = newName; });
            });
            (tournament.playoffs || []).forEach(replaceInMatch);
            (tournament.knockout?.rounds || []).forEach(r => (r.matches || []).forEach(replaceInMatch));
            replaceInMatch(tournament.knockout?.thirdPlaceMatch);
            (tournament.knockout?.seedSlots || []).forEach(slot => { if (slot.name === oldName) slot.name = newName; });
        }
        const profile = currentProfile();
        if (profile) {
            if (nameChanged && !profile.aliases.includes(oldName)) profile.aliases.push(oldName);
            profile.nickname = newName;
            profile.firstName = document.getElementById('playerEditFirstName')?.value.trim() ?? profile.firstName;
            profile.lastName = document.getElementById('playerEditLastName')?.value.trim() ?? profile.lastName;
            profile.realNameVisibility = document.getElementById('playerEditNameVisibility')?.value || profile.realNameVisibility || 'admins';
            profile.gender = document.getElementById('playerEditGender')?.value || profile.gender || 'Wolę nie podawać';
            profile.updatedAt = new Date().toISOString();
        }
        loggedPlayer = tournament.players.find(p => p.id === loggedPlayer.id) || loggedPlayer;
        P.save(); saveAndSync(); U.renderPlayerPanel();
        if (typeof renderPlayerPanel === 'function') renderPlayerPanel();
        showToast(nameChanged ? `Zmieniono nick z ${oldName} na ${newName} i zapisano profil.` : 'Zapisano dane profilu.', 'success');
    };

    U.toggleDirectory = function (show = true) {
        const host = document.getElementById('profileDirectory');
        if (!host) return;
        host.classList.toggle('hidden', !show);
        if (show) U.renderDirectory();
    };

    U.renderDirectory = function () {
        const host = document.getElementById('profileDirectoryList');
        if (!host) return;
        const query = P.normalizeText(document.getElementById('profileDirectorySearch')?.value || '');
        const viewer = currentProfile();
        const isAdmin = typeof isAdminLoggedIn !== 'undefined' && isAdminLoggedIn;
        const profiles = P.data.profiles.filter(profile => {
            const real = canShowPersonal(profile, isAdmin) ? `${profile.firstName || ''} ${profile.lastName || ''}` : '';
            return P.normalizeText(`${profile.nickname} ${real}`).includes(query);
        }).sort((a,b) => a.nickname.localeCompare(b.nickname, 'pl')).slice(0, 80);
        if (!profiles.length) { host.innerHTML = '<div class="text-xs text-gray-500">Nie znaleziono profili.</div>'; return; }
        const ranks = P.Archive?.getAllTimeStats?.() || [];
        host.innerHTML = profiles.map(profile => {
            const stat = ranks.find(row => row.profileId === profile.id);
            const personal = canShowPersonal(profile, isAdmin);
            return `<article class="bg-tekken-card border border-tekken-cardBorder rounded-lg p-3 space-y-2"><div class="flex items-start justify-between gap-2"><div><strong class="text-sm text-white">${esc(profile.nickname)}</strong><div class="text-[10px] text-gray-400">${personal ? esc(`${profile.firstName || ''} ${profile.lastName || ''}`.trim()) : 'Dane osobowe prywatne'}</div>${personal && profile.gender ? `<div class="text-[9px] text-gray-500">${esc(profile.gender)}</div>` : ''}</div><span class="text-[9px] text-tekken-gold">${stat ? `#${ranks.indexOf(stat) + 1}` : 'NOWY'}</span></div><div class="text-[10px] text-gray-400">${stat ? `${stat.wins} zwycięstw • ${stat.winRate.toFixed(1)}% • ${stat.placements[1] || 0} tytułów` : 'Brak zapisanych wyników'}</div><div class="flex flex-wrap gap-2"><button type="button" onclick="TekkenPlatform.Profiles.openProfile('${profile.id}')" class="px-3 py-1.5 bg-gray-800 border border-gray-600 rounded text-[9px] font-bold uppercase text-white">Zobacz profil</button>${viewer && viewer.id !== profile.id ? `<button type="button" onclick="TekkenPlatform.Profiles.chooseRecipient('${profile.id}')" class="px-3 py-1.5 bg-tekken-cyan/10 border border-tekken-cyan/40 rounded text-[9px] font-bold uppercase text-tekken-cyan">Napisz wiadomość</button>` : ''}</div></article>`;
        }).join('');
    };

    U.renderRecipientResults = function () {
        const input = document.getElementById('privateRecipientSearch');
        const host = document.getElementById('privateRecipientResults');
        if (!input || !host) return;
        const q = P.normalizeText(input.value);
        const me = currentProfile();
        if (q.length < 2) { host.innerHTML = ''; return; }
        const candidates = P.data.profiles.filter(p => p.id !== me?.id && P.normalizeText(p.nickname).includes(q)).slice(0, 8);
        host.innerHTML = candidates.length ? candidates.map(p => `<button type="button" onclick="TekkenPlatform.Profiles.chooseRecipient('${p.id}')" class="block w-full text-left px-3 py-2 bg-tekken-card border border-tekken-cardBorder hover:border-tekken-cyan rounded text-xs text-white">${esc(p.nickname)}</button>`).join('') : '<div class="text-[10px] text-gray-500">Nie znaleziono odbiorcy.</div>';
    };

    U.chooseRecipient = function (profileId) {
        const profile = P.findProfile(profileId);
        if (!profile) return;
        const id = document.getElementById('privateRecipientId'); if (id) id.value = profile.id;
        const input = document.getElementById('privateRecipientSearch'); if (input) input.value = profile.nickname;
        const host = document.getElementById('privateRecipientResults'); if (host) host.innerHTML = `<div class="text-[10px] text-emerald-300">Odbiorca: ${esc(profile.nickname)}</div>`;
        U.toggleDirectory(false);
    };

    U.sendPrivateMessage = function () {
        const from = currentProfile();
        const toId = document.getElementById('privateRecipientId')?.value;
        const text = document.getElementById('privateMessageText')?.value.trim();
        const to = P.findProfile(toId);
        if (!from || !to || !text) { showToast('Wybierz odbiorcę i wpisz treść wiadomości.', 'error'); return; }
        if (text.length > 2000) { showToast('Wiadomość może mieć maksymalnie 2000 znaków.', 'error'); return; }
        P.data.privateMessages.unshift({ id: P.makeId('dm'), fromProfileId: from.id, toProfileId: to.id, fromNickname: from.nickname,
            toNickname: to.nickname, text, createdAt: new Date().toISOString(), readAt: null });
        P.data.privateMessages = P.data.privateMessages.slice(0, 1000);
        P.save();
        document.getElementById('privateMessageText').value = '';
        U.setMessageFolder('outbox');
        showToast('Wiadomość została wysłana.', 'success');
    };

    U.messageFolder = 'inbox';
    U.setMessageFolder = function (folder) {
        U.messageFolder = folder === 'outbox' ? 'outbox' : 'inbox';
        const inbox = document.getElementById('privateInboxTab'), outbox = document.getElementById('privateOutboxTab');
        if (inbox) inbox.className = U.messageFolder === 'inbox' ? 'px-3 py-1 bg-tekken-cyan text-black rounded text-[10px] font-bold uppercase' : 'px-3 py-1 bg-gray-800 text-gray-300 rounded text-[10px] font-bold uppercase';
        if (outbox) outbox.className = U.messageFolder === 'outbox' ? 'px-3 py-1 bg-tekken-cyan text-black rounded text-[10px] font-bold uppercase' : 'px-3 py-1 bg-gray-800 text-gray-300 rounded text-[10px] font-bold uppercase';
        U.renderMessages();
    };

    U.updateUnreadBadge = function () {
        const badge = document.getElementById('playerUnreadBadge');
        if (!badge) return;
        const me = currentProfile();
        const unread = me ? (P.data.privateMessages || []).filter(m => m.toProfileId === me.id && !m.readAt).length : 0;
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.classList.toggle('hidden', unread < 1);
        badge.setAttribute('aria-label', unread ? `${unread} nieprzeczytanych wiadomości` : 'Brak nowych wiadomości');
    };

    U.renderPlayerHistory = function () {
        const statsHost = document.getElementById('playerAllTimeStats');
        const archivesHost = document.getElementById('playerPreviousTournaments');
        const profile = currentProfile();
        if (!profile) return;
        const all = P.Archive?.getAllTimeStats?.() || [];
        const row = all.find(r => r.profileId === profile.id);
        if (statsHost) statsHost.innerHTML = row
            ? `<div class="grid grid-cols-2 md:grid-cols-4 gap-2"><div class="bg-tekken-bg rounded p-3"><div class="text-[9px] text-gray-500">MIEJSCE</div><div class="font-teko text-2xl text-tekken-gold">${all.indexOf(row)+1}</div></div><div class="bg-tekken-bg rounded p-3"><div class="text-[9px] text-gray-500">MECZE</div><div class="font-teko text-2xl text-white">${row.matches}</div></div><div class="bg-tekken-bg rounded p-3"><div class="text-[9px] text-gray-500">W / P</div><div class="font-teko text-2xl text-white">${row.wins} / ${row.losses}</div></div><div class="bg-tekken-bg rounded p-3"><div class="text-[9px] text-gray-500">WYGRANE</div><div class="font-teko text-2xl text-emerald-300">${Number(row.winRate).toFixed(1)}%</div></div></div><div class="text-[10px] text-gray-400 mt-2">Turnieje: ${row.tournaments} • Wyjścia z grupy: ${row.groupAdvances} • 1./2./3. miejsce: ${row.placements[1]||0}/${row.placements[2]||0}/${row.placements[3]||0}</div>`
            : '<div class="text-xs text-gray-500">Brak danych historycznych dla tego profilu.</div>';
        if (archivesHost) {
            const items = (P.data.archives || []).filter(a => a.includeInAllTime !== false).map(a => {
                const records = a.type === 'historical' ? (a.manualStats || []) : (a.snapshot ? P.Archive.computeTournamentStats(a.snapshot) : []);
                const participant = records.find(r => r.profileId === profile.id || P.normalizeText(r.name) === P.normalizeText(profile.nickname));
                return participant ? {archive:a, row:participant} : null;
            }).filter(Boolean).reverse();
            archivesHost.innerHTML = items.length ? items.map(({archive,row}) => `<article class="flex items-center justify-between gap-3 bg-tekken-bg border border-tekken-cardBorder rounded-lg p-3"><div class="min-w-0"><strong class="block text-xs text-white truncate">${esc(archive.title)}</strong><span class="text-[9px] text-gray-500">${esc(archive.date || '')} • ${Number(row.wins)||0}W-${Number(row.losses)||0}P • ${row.place ? `miejsce ${row.place}` : row.placements ? `miejsce ${Object.keys(row.placements)[0] || '—'}` : 'udział'}</span></div><button type="button" onclick="TekkenPlatform.Archive.showArchiveDetails('${archive.id}')" class="shrink-0 px-3 py-1.5 bg-gray-800 rounded text-[9px] font-bold uppercase text-white">Podgląd</button></article>`).join('') : '<div class="text-xs text-gray-500">Brak poprzednich turniejów w archiwum.</div>';
        }
    };

    U.openProfile = function (profileId) {
        const profile = P.findProfile(profileId);
        if (!profile) return;
        let modal = document.getElementById('playerProfileModal');
        if (!modal) {
            modal = document.createElement('div'); modal.id='playerProfileModal'; modal.className='fixed inset-0 z-[90] hidden items-center justify-center bg-black/80 backdrop-blur-sm p-4';
            modal.innerHTML='<div class="w-full max-w-xl max-h-[85vh] overflow-y-auto bg-tekken-card border border-tekken-cyan/50 rounded-xl p-5 shadow-2xl"><div class="flex justify-between items-center gap-2 border-b border-tekken-cardBorder pb-2"><h3 id="playerProfileModalTitle" class="font-teko text-3xl text-white uppercase">Profil gracza</h3><button type="button" onclick="TekkenPlatform.Profiles.closeProfile()" class="text-gray-400 hover:text-white">✕</button></div><div id="playerProfileModalBody" class="pt-4 space-y-4"></div></div>';
            modal.addEventListener('click', e => { if (e.target === modal) U.closeProfile(); }); document.body.appendChild(modal);
        }
        const stat=allTimeForProfile(profile.id), admin=typeof isAdminLoggedIn!=='undefined' && isAdminLoggedIn;
        const personal=canShowPersonal(profile,admin);
        document.getElementById('playerProfileModalTitle').textContent=profile.nickname;
        document.getElementById('playerProfileModalBody').innerHTML = `<div class="text-xs text-gray-300">${personal ? esc(`${profile.firstName||''} ${profile.lastName||''}`.trim()) : 'Dane osobowe prywatne'}${personal && profile.gender ? ` • ${esc(profile.gender)}` : ''}</div>${stat ? `<div class="grid grid-cols-2 md:grid-cols-4 gap-2">${[['Mecze',stat.matches],['Wygrane',stat.wins],['Przegrane',stat.losses],['Win rate',`${stat.winRate.toFixed(1)}%`],['Wyjścia z grupy',stat.groupAdvances],['Turnieje',stat.tournaments],['Mistrzostwa',stat.placements[1]||0],['Podium',stat.podiums||0]].map(([label,value])=>`<div class="bg-tekken-bg rounded p-3"><div class="text-[9px] text-gray-500 uppercase">${label}</div><div class="font-teko text-2xl text-white">${value}</div></div>`).join('')}</div><div class="text-xs text-gray-400">Etapy: 1/16 ${stat.stages.round32||0} • 1/8 ${stat.stages.round16||0} • Ćwierćfinały ${stat.stages.quarterfinal||0} • Półfinały ${stat.stages.semifinal||0} • Finały ${stat.stages.final||0}</div>` : '<div class="text-xs text-gray-500">Profil nie ma jeszcze statystyk archiwalnych.</div>'}`;
        modal.classList.remove('hidden'); modal.classList.add('flex');
    };
    U.closeProfile = function () { const modal=document.getElementById('playerProfileModal'); if(modal){modal.classList.add('hidden');modal.classList.remove('flex');} };

    U.enhancePlayerNameLinks = function () {
        const root = document.getElementById('playerActiveDashboard');
        if (!root || !loggedPlayer) return;
        const names = (tournament.players || []).filter(p => p?.name && p.status !== 'pending').sort((a,b)=>b.name.length-a.name.length);
        if (!names.length) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes=[]; while(walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(node => {
            const parent=node.parentElement;
            if (!parent || parent.closest('button,a,input,textarea,select,script,style,.player-profile-link,[contenteditable="true"]')) return;
            const text=node.nodeValue;
            const matches=[];
            names.forEach(player => {
                const escaped=player.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
                const re=new RegExp(`(^|[^\\p{L}\\p{N}_])(${escaped})(?=$|[^\\p{L}\\p{N}_])`,'gu');
                let m; while((m=re.exec(text))) matches.push({start:m.index+m[1].length,end:m.index+m[1].length+m[2].length,player});
            });
            matches.sort((a,b)=>a.start-b.start || b.end-a.end);
            const filtered=[]; let cursor=-1; matches.forEach(m=>{if(m.start>=cursor){filtered.push(m);cursor=m.end;}});
            if(!filtered.length) return;
            const frag=document.createDocumentFragment(); let pos=0;
            filtered.forEach(m=>{
                frag.appendChild(document.createTextNode(text.slice(pos,m.start)));
                const btn=document.createElement('button');
                btn.type='button'; btn.className='player-profile-link'; btn.textContent=text.slice(m.start,m.end);
                const stat = allTimeForProfile(getProfileId(m.player));
                const tooltip = stat
                    ? `${m.player.name} — ${stat.matches} meczów, ${stat.wins} zwycięstw, ${stat.losses} porażek, ${stat.winRate.toFixed(1)}% wygranych, ${stat.groupAdvances} wyjść z grup, ${stat.tournaments} turniejów. Kliknij, aby otworzyć profil.`
                    : `${m.player.name} — brak statystyk archiwalnych. Kliknij, aby otworzyć profil.`;
                btn.title = tooltip; btn.setAttribute('aria-label', `Otwórz profil gracza ${m.player.name}. ${tooltip}`);
                btn.onclick=()=>U.openProfile(getProfileId(m.player));
                frag.appendChild(btn); pos=m.end;
            });
            frag.appendChild(document.createTextNode(text.slice(pos))); node.replaceWith(frag);
        });
    };

    U.renderMessages = function () {
        const host = document.getElementById('privateMessagesList');
        if (!host) return;
        const me = currentProfile();
        if (!me) { host.innerHTML = '<div class="text-[10px] text-gray-500">Zaloguj się, aby zobaczyć wiadomości.</div>'; return; }
        const list = (P.data.privateMessages || []).filter(m => U.messageFolder === 'inbox' ? m.toProfileId === me.id : m.fromProfileId === me.id);
        if (!list.length) { host.innerHTML = '<div class="text-[10px] text-gray-500">Brak wiadomości w tym folderze.</div>'; return; }
        host.innerHTML = list.map(m => {
            const unread = U.messageFolder === 'inbox' && !m.readAt;
            const other = U.messageFolder === 'inbox' ? m.fromNickname : m.toNickname;
            return `<article class="rounded-lg p-3 border ${unread ? 'border-tekken-cyan/60 bg-tekken-cyan/5' : 'border-tekken-cardBorder bg-tekken-card'}"><div class="flex justify-between gap-2"><strong class="text-xs text-white">${U.messageFolder === 'inbox' ? 'Od: ' : 'Do: '}${esc(other)}</strong><span class="text-[9px] text-gray-500">${new Date(m.createdAt).toLocaleString('pl-PL')}</span></div><p class="mt-2 text-xs text-gray-200 whitespace-pre-wrap">${esc(m.text)}</p>${unread ? `<button type="button" onclick="TekkenPlatform.Profiles.markMessageRead('${m.id}')" class="mt-2 text-[9px] text-tekken-cyan underline">Oznacz jako przeczytane</button>` : ''}</article>`;
        }).join('');
        U.updateUnreadBadge();
    };

    U.markMessageRead = function (messageId) {
        const message = P.data.privateMessages.find(m => m.id === messageId);
        const me = currentProfile();
        if (!message || !me || message.toProfileId !== me.id) return;
        message.readAt = new Date().toISOString(); message.updatedAt = message.readAt; P.save(); U.renderMessages(); U.updateUnreadBadge();
    };

    U.renderPlayerPanel();
})();
