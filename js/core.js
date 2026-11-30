const DEFAULT_TEKKEN_CHARACTERS = [
            "Akuma", "Alisa", "Anna", "Armor King", "Asuka", "Bob", "Bryan", "Claudio", 
            "Devil Jin", "Eddy", "Eliza", "Fahkumram", "Ganryu", "Geese", "Gigas", "Heihachi", 
            "Hwoarang", "Jack-7", "Jin", "Julia", "Kazuya", "King", "Kuma", "Kunimitsu", "Lars", 
            "Law", "Lee", "Lei", "Leo", "Leroy", "Lidia", "Lili", "Lucky Chloe", "Marduk", 
            "Master Raven", "Miguel", "Negan", "Nina", "Noctis", "Panda", "Paul", "Shaheen", 
            "Steve", "Vince", "Xiaoyu", "Yoshimitsu", "Zafina"
        ].sort();

        let tournament = {
            players: [],
            customCharacters: [],
            enforceUniqueChars: true,
            assignmentMode: 'auto',
            groupCapacity: 4,
            customGroupCount: 0,
            enableThirdPlaceTable: true,
            playerBracketVisible: true,
            characterOverrides: {},
            branding: { mode: 'system', roman: 'SYS', title: 'System zarządzania', accent: 'turniejem', subtitle: 'PLATFORMA TURNIEJOWA' },
            messages: [],
            seriesConfig: { semi: 2, final: 3, thirdPlace: 3 },
            tiebreaker: 'diff',
            groups: [],
            playoffs: [],
            knockout: { rounds: [], thirdPlaceMatch: null },
            surveys: [],
            status: 'setup'
        };

        let appRole = 'player';
        let isAdminLoggedIn = false;
        let authStateRevision = 0; // zapobiega nadpisaniu nowszego stanu logowania przez starszy callback Firebase
        let loggedPlayer = null;
        let currentActiveMatch = null;
        let playerSubmitMatchTarget = null;
        let isFirebaseConnected = false;
        let firebaseDb = null;
        let isLiveMenuVisible = true;
        let selectedPlayerGroup = null;
        let liveScrollInterval = null;
        let liveScrollResumeTimeout = null;
        let liveMenuAutoHideTimeout = null;
        let isLivePresentationMode = false;
        let isLiveAutoScrolling = false;
        let livePresentationWindow = null;
        let liveScrollStartY = 0;

        const bc = new BroadcastChannel('tekken_tournament_channel');

        const firebaseConfig = {
            apiKey: "AIzaSyAAgTHO9V-5X0-ay5IL-RXZ0_YhQy1wl1g",
            authDomain: "tekkentournament.firebaseapp.com",
            databaseURL: "https://tekkentournament-default-rtdb.europe-west1.firebasedatabase.app",
            projectId: "tekkentournament",
            storageBucket: "tekkentournament.firebasestorage.app",
            messagingSenderId: "33002728284",
            appId: "1:33002728284:web:6166b6c0c30e9f249d6f99",
            measurementId: "G-18VXJDJ93H"
        };
        // Publiczny klucz witryny App Check nie jest częścią obiektu firebase.initializeApp().
        // Uzupełnij go po rejestracji aplikacji Web w Firebase App Check.
        const recaptchaEnterpriseSiteKey = "6LcJKzouAAAAAMYOQ_ehq4wJtzUpDNuhXbwfcyVE";

        function getCharacterPoolEntries() {
            const overrides = tournament.characterOverrides || {};
            const defaults = DEFAULT_TEKKEN_CHARACTERS.map(original => ({
                key: original,
                name: overrides[original] || original,
                isCustom: false
            }));
            const custom = (tournament.customCharacters || []).map((name, idx) => ({
                key: `custom:${idx}:${name}`,
                name,
                originalName: name,
                isCustom: true,
                customIndex: idx
            }));
            return [...defaults, ...custom].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
        }

        function getFullCharacterList() {
            return [...new Set(getCharacterPoolEntries().map(entry => entry.name))].sort((a, b) => a.localeCompare(b, 'pl'));
        }

        function escapeHTML(value) {
            return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        }

        function normalizeTournamentData(data) {
            if (!data) return;
            if (!data.players) data.players = [];
            if (!data.customCharacters) data.customCharacters = [];
            if (data.enforceUniqueChars === undefined) data.enforceUniqueChars = true;
            if (!data.groups) data.groups = [];
            if (!data.playoffs) data.playoffs = [];
            if (!data.surveys) data.surveys = [];
            if (!data.knockout) data.knockout = { rounds: [], thirdPlaceMatch: null };
            if (!data.knockout.rounds) data.knockout.rounds = [];
            if (!data.status) data.status = 'setup';
            if (!data.groupCapacity) data.groupCapacity = 4;
            if (data.customGroupCount === undefined) data.customGroupCount = 0;
            if (data.enableThirdPlaceTable === undefined) data.enableThirdPlaceTable = true;
            if (data.playerBracketVisible === undefined) data.playerBracketVisible = true;
            if (!data.characterOverrides) data.characterOverrides = {};
            if (!data.branding) data.branding = { mode: 'system', roman: 'SYS', title: 'System zarządzania', accent: 'turniejem', subtitle: 'PLATFORMA TURNIEJOWA' };
            const defaultBrandingMode = data.status && data.status !== 'setup' ? 'event' : 'system';
            data.branding = { mode: defaultBrandingMode, roman: 'XIII', title: 'Turniej', accent: 'w Tekken 7', subtitle: '', ...data.branding };
            if (!['system', 'event'].includes(data.branding.mode)) data.branding.mode = defaultBrandingMode;
            if (!Array.isArray(data.messages)) data.messages = [];
            if (!data.seriesConfig) data.seriesConfig = {};
            data.seriesConfig = { semi: 2, final: 3, thirdPlace: 3, ...data.seriesConfig };
            if (!data.assignmentMode) data.assignmentMode = 'auto';
            if (!data.tiebreaker) data.tiebreaker = 'diff';

            if (data.groups && data.groups.length > 0) {
                data.groups.forEach(g => {
                    if (g.rounds && g.matches) {
                        const roundMatchesMap = {};
                        g.rounds.forEach(r => {
                            if (r.matches) {
                                r.matches.forEach(rm => {
                                    if (rm.globalNum) roundMatchesMap[rm.globalNum] = rm;
                                });
                            }
                        });
                        g.matches = g.matches.map(m => roundMatchesMap[m.globalNum] || m);
                    }
                });
            }
        }

        function initFirebase() {
            if (firebaseConfig.apiKey && firebaseConfig.databaseURL) {
                try {
                    firebase.initializeApp(firebaseConfig);
                    // App Check musi zostać uruchomiony przed pierwszym użyciem usług Firebase.
                    if (firebase.appCheck && recaptchaEnterpriseSiteKey && !recaptchaEnterpriseSiteKey.startsWith('UZUPELNIJ_')) {
                        try {
                            const appCheckActivation = firebase.appCheck().activate(
                                new firebase.appCheck.ReCaptchaEnterpriseProvider(recaptchaEnterpriseSiteKey),
                                true
                            );
                            // activate() może odrzucić Promise asynchronicznie; pokaż pełny błąd w konsoli.
                            if (appCheckActivation && typeof appCheckActivation.catch === 'function') {
                                appCheckActivation.catch((appCheckError) => {
                                    console.error('Nie udało się aktywować Firebase App Check. Sprawdź typ klucza Enterprise, domenę i rejestrację aplikacji w Firebase Console:', appCheckError);
                                });
                            }
                        } catch (appCheckError) {
                            console.error('Nie udało się uruchomić Firebase App Check. Sprawdź typ klucza Enterprise, domenę i rejestrację aplikacji w Firebase Console:', appCheckError);
                        }
                    } else {
                        console.warn('Firebase App Check nie jest aktywny: uzupełnij recaptchaEnterpriseSiteKey w js/core.js i zarejestruj aplikację w Firebase Console.');
                    }
                    firebaseDb = firebase.database();
                    isFirebaseConnected = true;

                    firebase.auth().onAuthStateChanged(async (user) => {
                        const revision = ++authStateRevision;
                        const observedUid = user?.uid || null;
                        let hasAdminClaim = false;
                        if (user) {
                            try {
                                // Wymuś świeży token, aby po nadaniu Custom Claim nie użyć starego cache.
                                const tokenResult = await user.getIdTokenResult(true);
                                hasAdminClaim = tokenResult.claims?.admin === true;
                            } catch (claimError) {
                                console.error('Nie udało się odświeżyć tokenu/uprawnień administratora:', claimError);
                            }
                        }
                        // Ignoruj opóźniony callback, jeśli w międzyczasie zmieniło się konto.
                        if (revision !== authStateRevision) return;
                        const currentUid = firebase.auth().currentUser?.uid || null;
                        if (currentUid !== observedUid) return;
                        isAdminLoggedIn = hasAdminClaim;
                        if (!isAdminLoggedIn && appRole === 'organizer') setAppRole('player');
                        if (typeof renderApp === 'function') renderApp();
                    });

                    const statusBadge = document.getElementById('cloudStatusBadge');
                    if (statusBadge) {
                        statusBadge.className = "text-[10px] font-bold px-2 py-1 rounded bg-emerald-950 text-emerald-300 border border-emerald-700 flex items-center gap-1";
                        statusBadge.innerHTML = `<i data-lucide="cloud" class="w-3 h-3 text-emerald-400"></i> Cloud: Połączono`;
                        if (window.lucide && lucide.createIcons) lucide.createIcons();
                    }

                    firebaseDb.ref('tournament_data').on('value', (snapshot) => {
                        const val = snapshot.val();
                        if (val) {
                            normalizeTournamentData(val);
                            tournament = val;
                            renderApp();
                        }
                    });
                } catch(e) {
                    console.warn("Firebase Init Warning:", e);
                }
            }
        }

        function showToast(message, type = 'info') {
            const container = document.getElementById('toastContainer');
            if (!container) return;
            const toast = document.createElement('div');
            const bgClass = type === 'success' ? 'bg-emerald-950 border-emerald-500 text-emerald-200' :
                            type === 'error' ? 'bg-rose-950 border-rose-500 text-rose-200' :
                            'bg-tekken-card border-tekken-cyan text-tekken-cyan';

            toast.className = `pointer-events-auto px-4 py-3 rounded-lg border text-xs font-bold font-rajdhani shadow-2xl transition-all flex items-center gap-2 ${bgClass}`;
            toast.innerHTML = `<span>${message}</span>`;
            container.appendChild(toast);
            setTimeout(() => { toast.remove(); }, 3500);
        }

        function requireAdminAction(action = 'wykonać tę operację') {
            if (isAdminLoggedIn === true) return true;
            showToast(`Tylko zalogowany organizator może ${action}.`, 'error');
            return false;
        }

        function toggleActionMenu(e) {
            if (e) e.stopPropagation();
            const menu = document.getElementById('actionDropdownMenu');
            if (menu) menu.classList.toggle('hidden');
        }

        document.addEventListener('click', (e) => {
            const menu = document.getElementById('actionDropdownMenu');
            if (menu && !menu.classList.contains('hidden')) {
                if (!e.target.closest('.relative')) {
                    menu.classList.add('hidden');
                }
            }
        });

        function setAppRole(role) {
            if (role === 'organizer' && !isAdminLoggedIn) {
                openAdminAuthModal();
                return;
            }

            appRole = role;
            const btnOrg = document.getElementById('btn-role-org');
            const btnPlayer = document.getElementById('btn-role-player');
            const mainOrg = document.getElementById('mainOrganizerArea');
            const mainPlayer = document.getElementById('mainPlayerArea');
            const navTabsOrg = document.getElementById('navTabsOrg');
            const adminActions = document.getElementById('adminHeaderActions');
            const playerAuthInfo = document.getElementById('playerAuthHeaderInfo');
            const btnLive = document.getElementById('btnOpenLiveWindow');

            if (role === 'organizer') {
                btnOrg.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red flex items-center gap-1.5";
                btnPlayer.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white flex items-center gap-1.5";
                mainOrg.classList.remove('hidden');
                mainPlayer.classList.add('hidden');
                navTabsOrg.classList.remove('hidden');
                adminActions.classList.remove('hidden');
                playerAuthInfo.classList.add('hidden');
                if (btnLive) btnLive.classList.remove('hidden');
                renderSurveyAnalytics();
            } else {
                btnPlayer.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red flex items-center gap-1.5";
                btnOrg.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white flex items-center gap-1.5";
                mainOrg.classList.add('hidden');
                mainPlayer.classList.remove('hidden');
                navTabsOrg.classList.add('hidden');
                adminActions.classList.add('hidden');
                playerAuthInfo.classList.remove('hidden');
                if (btnLive) btnLive.classList.add('hidden');
                renderPlayerPanel();
            }
        }

        function showAdminLoginError(message, detail = '') {
            const box = document.getElementById('adminLoginError');
            if (!box) {
                showToast(message, 'error');
                return;
            }
            box.replaceChildren();
            const title = document.createElement('div');
            title.className = 'font-bold';
            title.textContent = String(message || 'Nie udało się zalogować.');
            box.appendChild(title);
            if (detail) {
                const details = document.createElement('pre');
                details.className = 'mt-2 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-rose-100/90';
                details.textContent = String(detail);
                box.appendChild(details);
            }
            box.classList.remove('hidden');
        }

        function clearAdminLoginError() {
            const box = document.getElementById('adminLoginError');
            if (box) {
                box.classList.add('hidden');
                box.replaceChildren();
            }
        }

        function openAdminAuthModal() {
            document.getElementById('adminLoginUser').value = '';
            document.getElementById('adminLoginPass').value = '';
            clearAdminLoginError();
            document.getElementById('adminAuthModal').classList.remove('hidden');
        }

        function closeAdminAuthModal() {
            document.getElementById('adminAuthModal').classList.add('hidden');
        }

        async function handleAdminLogin(e) {
            e.preventDefault();
            const email = document.getElementById('adminLoginUser').value.trim();
            const password = document.getElementById('adminLoginPass').value.trim();

            clearAdminLoginError();
            if (!email || !password) {
                showAdminLoginError('Wprowadź e-mail i hasło administratora.');
                return;
            }

            try {
                const userCredential = await firebase.auth().signInWithEmailAndPassword(email, password);
                const tokenResult = await userCredential.user.getIdTokenResult(true);
                if (tokenResult.claims?.admin !== true) {
                    const authenticatedUid = userCredential.user.uid;
                    await firebase.auth().signOut();
                    isAdminLoggedIn = false;
                    showAdminLoginError(
                        'Dane logowania są poprawne, ale to konto nie ma uprawnienia administratora.',
                        `UID zalogowanego konta: ${authenticatedUid}\nWymagany Firebase Custom Claim: admin = true\nSprawdź UID w Authentication → Users, nadaj rolę skryptem set-admin-claim.js, a następnie zaloguj się ponownie.`
                    );
                    return;
                }
                isAdminLoggedIn = true;
                clearAdminLoginError();
                closeAdminAuthModal();
                showToast(`Zalogowano jako organizator (${userCredential.user.email})`, "success");
                setAppRole('organizer');
            } catch (error) {
                console.error("Błąd logowania Firebase Auth:", error.code, error.message);
                const authMessages = {
                    'auth/invalid-email': 'Adres e-mail ma nieprawidłowy format.',
                    'auth/user-disabled': 'To konto administratora zostało wyłączone w Firebase Authentication.',
                    'auth/user-not-found': 'Nie znaleziono takiego konta w Firebase Authentication.',
                    'auth/wrong-password': 'Hasło administratora jest nieprawidłowe.',
                    'auth/invalid-credential': 'Nieprawidłowy e-mail lub hasło administratora.',
                    'auth/too-many-requests': 'Zbyt wiele prób logowania. Spróbuj później lub sprawdź blokadę konta.',
                    'auth/network-request-failed': 'Brak połączenia z usługą Firebase Authentication.',
                    'auth/operation-not-allowed': 'Logowanie e-mail/hasło jest wyłączone w Firebase Authentication → Sign-in method.',
                    'auth/invalid-api-key': 'Klucz API Firebase jest nieprawidłowy lub należy do innego projektu.',
                    'auth/app-not-authorized': 'Domena aplikacji nie jest autoryzowana w Firebase Authentication.'
                };
                const friendlyMessage = authMessages[error.code] || 'Firebase nie pozwolił zalogować konta administratora.';
                const diagnostic = [
                    `Kod błędu: ${error.code || 'nieznany'}`,
                    `Opis: ${error.message || 'brak dodatkowego opisu'}`,
                    'Sprawdź także konsolę przeglądarki (F12 → Console) oraz Authentication → Sign-in method.'
                ].join('\n');
                showAdminLoginError(friendlyMessage, diagnostic);
            }
        }

        function logoutAdmin() {
            if (isFirebaseConnected && firebase.auth) {
                firebase.auth().signOut().then(() => {
                    isAdminLoggedIn = false;
                    setAppRole('player');
                    showToast("Wylogowano z panelu administratora", "info");
                }).catch(() => {
                    showToast("Błąd podczas wylogowywania", "error");
                });
            } else {
                isAdminLoggedIn = false;
                setAppRole('player');
                showToast("Wylogowano z panelu administratora", "info");
            }
        }

        function setAuthTab(tab) {
            const btnLogin = document.getElementById('btn-auth-login');
            const btnReg = document.getElementById('btn-auth-reg');
            const formLogin = document.getElementById('formLogin');
            const formRegister = document.getElementById('formRegister');

            if (tab === 'login') {
                btnLogin.className = "w-1/2 py-2 font-rajdhani font-bold text-sm uppercase text-tekken-red border-b-2 border-tekken-red";
                btnReg.className = "w-1/2 py-2 font-rajdhani font-bold text-sm uppercase text-gray-400 hover:text-white";
                formLogin.classList.remove('hidden');
                formRegister.classList.add('hidden');
            } else {
                btnReg.className = "w-1/2 py-2 font-rajdhani font-bold text-sm uppercase text-tekken-cyan border-b-2 border-tekken-cyan";
                btnLogin.className = "w-1/2 py-2 font-rajdhani font-bold text-sm uppercase text-gray-400 hover:text-white";
                formRegister.classList.remove('hidden');
                formLogin.classList.add('hidden');
                updateRegistrationFormLockStatus();
            }
        }

        function updateRegistrationFormLockStatus() {
            const lockNotice = document.getElementById('registrationLockedNotice');
            const fields = document.getElementById('registerFields');
            if (tournament.status !== 'setup') {
                if (lockNotice) lockNotice.classList.remove('hidden');
                if (fields) fields.classList.add('hidden');
            } else {
                if (lockNotice) lockNotice.classList.add('hidden');
                if (fields) fields.classList.remove('hidden');
            }
        }

        function handlePlayerRegister(e) {
            e.preventDefault();
            if (tournament.status !== 'setup') {
                showToast("Rejestracja na turniej została zamknięta!", "error");
                return;
            }

            const login = document.getElementById('regLogin').value.trim();
            const name = document.getElementById('regName').value.trim();
            const pass = document.getElementById('regPassword').value;
            const firstTime = document.getElementById('regFirstTime').value === 'yes';

            if (!login || !name || !pass) return;

            if (login.length > 15 || name.length > 15) {
                showToast("Login i Nick nie mogą przekraczać 15 znaków!", "error");
                return;
            }

            if (tournament.players.some(p => p.login === login || p.name === name)) {
                showToast("Login lub Nazwa gracza jest już zajęta!", "error");
                return;
            }

            const newPlayer = {
                id: 'p_' + Date.now(),
                login: login,
                password: pass,
                name: name,
                rank: firstTime ? 0 : 10,
                status: 'pending',
                manualGroup: 'A',
                firstTime: firstTime,
                votedSurvey: false
            };

            tournament.players.push(newPlayer);
            saveAndSync();

            loggedPlayer = newPlayer;
            localStorage.setItem('loggedPlayerId', newPlayer.id);

            document.getElementById('regLogin').value = '';
            document.getElementById('regName').value = '';
            document.getElementById('regPassword').value = '';

            showToast("Zarejestrowano pomyślnie! Oczekujesz na zatwierdzenie.", "success");
            renderApp();
            renderPlayerPanel();
        }

        function handlePlayerLogin(e) {
            e.preventDefault();
            const login = document.getElementById('loginUsername').value.trim();
            const pass = document.getElementById('loginPassword').value;

            const player = tournament.players.find(p => p.login === login && p.password === pass);
            if (!player) {
                showToast("Nieprawidłowy login lub hasło!", "error");
                return;
            }

            loggedPlayer = player;
            localStorage.setItem('loggedPlayerId', player.id);
            showToast(`Zalogowano jako ${player.name}`, "success");
            renderPlayerPanel();
        }

        function logoutPlayer() {
            loggedPlayer = null;
            selectedPlayerGroup = null;
            localStorage.removeItem('loggedPlayerId');
            showToast("Wylogowano", "info");
            renderPlayerPanel();
        }

        function togglePlayerPasswordForm() {
            const box = document.getElementById('playerChangePasswordBox');
            if (box) box.classList.toggle('hidden');
        }

        function handlePlayerPasswordChange(e) {
            e.preventDefault();
            if (!loggedPlayer) return;
            const oldPass = document.getElementById('playerOldPass').value;
            const newPass = document.getElementById('playerNewPass').value;

            const p = tournament.players.find(x => x.id === loggedPlayer.id);
            if (!p || p.password !== oldPass) {
                showToast("Nieprawidłowe obecne hasło!", "error");
                return;
            }

            if (!newPass || newPass.length < 3) {
                showToast("Nowe hasło musi mieć min. 3 znaki!", "error");
                return;
            }

            p.password = newPass;
            loggedPlayer.password = newPass;
            saveAndSync();
            togglePlayerPasswordForm();
            document.getElementById('playerOldPass').value = '';
            document.getElementById('playerNewPass').value = '';
            showToast("Hasło zostało zmienione!", "success");
        }

                function resetPlayerPassword(playerId) {
            if (!requireAdminAction("resetować hasła graczy")) return;
            const p = tournament.players.find(x => x.id === playerId);
            if (!p) return;
            p.password = '123';
            saveAndSync();
            showToast(`Hasło dla gracza ${p.name} zostało zresetowane do: 123`, "success");
        }

                function addCustomCharacter(e) {
            if (!requireAdminAction("dodawać postacie")) return;
            e.preventDefault();
            const input = document.getElementById('newCharacterInput');
            const name = input.value.trim();
            if (!name) return;

            const full = getFullCharacterList();
            if (full.map(c => c.toLowerCase()).includes(name.toLowerCase())) {
                showToast("Ta postać już istnieje w bazie!", "error");
                return;
            }

            if (!tournament.customCharacters) tournament.customCharacters = [];
            tournament.customCharacters.push(name);
            input.value = '';
            saveAndSync();
            renderApp();
            showToast(`Dodano nową postać: ${name}`, "success");
        }

        function removeCustomCharacter(idx) {
            if (!isAdminLoggedIn) {
                showToast("Usuwanie postaci jest dostępne wyłącznie dla organizatora.", "error");
                return;
            }
            const chars = tournament.customCharacters || [];
            const name = chars[idx];
            if (name === undefined) return;
            if (!confirm(`Czy na pewno usunąć postać „${name}” z puli? Zapisane wyniki meczów pozostaną bez zmian.`)) return;
            chars.splice(idx, 1);
            tournament.customCharacters = chars;
            saveAndSync();
            renderSetup();
            renderPlayerPanel();
            showToast(`Usunięto postać: ${name}`, 'success');
        }

        function renderCustomCharacters() {
            const container = document.getElementById('customCharactersList');
            const count = document.getElementById('customCharactersCount');
            if (!container) return;
            const entries = getCharacterPoolEntries();
            if (count) count.textContent = `${entries.length} postaci łącznie (${(tournament.customCharacters || []).length} własnych)`;
            if (!entries.length) {
                container.innerHTML = '<div class="text-xs text-gray-500 italic">Pula postaci jest pusta.</div>';
                return;
            }
            container.innerHTML = entries.map((entry, idx) => `
                <div class="bg-tekken-bg border border-tekken-cardBorder rounded-lg p-2.5 space-y-2">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-[9px] uppercase font-bold tracking-wider ${entry.isCustom ? 'text-tekken-gold' : 'text-gray-500'}">${entry.isCustom ? 'Własna postać' : 'Postać z puli podstawowej'}</span>
                        ${entry.isCustom ? `<button type="button" onclick="removeCustomCharacter(${entry.customIndex})" title="Usuń postać" class="shrink-0 p-1 rounded text-gray-500 hover:text-rose-400 hover:bg-rose-950/40 transition"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ''}
                    </div>
                    <div class="flex items-center gap-2">
                        <input id="characterEdit_${idx}" value="${escapeHTML(entry.name)}" maxlength="40" class="min-w-0 flex-1 bg-tekken-card border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-white font-bold">
                        <button type="button" onclick="renameCharacterByIndex(${idx})" class="shrink-0 px-2.5 py-1.5 bg-tekken-cyan/15 border border-tekken-cyan/40 text-tekken-cyan rounded text-[10px] font-bold uppercase">Zapisz</button>
                    </div>
                </div>
            `).join('');
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

        function renameCharacterByIndex(index) {
            const entry = getCharacterPoolEntries()[index];
            const input = document.getElementById(`characterEdit_${index}`);
            if (!entry || !input) return;
            renameCharacter(entry.key, input.value);
        }

        function renameCharacter(characterKey, newName) {
            if (!isAdminLoggedIn) {
                showToast('Edycja puli postaci jest dostępna wyłącznie dla organizatora.', 'error');
                return;
            }
            const name = String(newName || '').trim();
            if (!name) {
                showToast('Nazwa postaci nie może być pusta.', 'error');
                return;
            }
            const entries = getCharacterPoolEntries();
            const entry = entries.find(item => item.key === characterKey);
            if (!entry) return;
            const oldName = entry.name;
            const duplicate = getFullCharacterList().some(existing => existing.toLocaleLowerCase() === name.toLocaleLowerCase() && existing !== oldName);
            if (duplicate) {
                showToast('Postać o takiej nazwie już istnieje w puli.', 'error');
                return;
            }
            if (oldName === name) return;

            if (entry.isCustom) {
                tournament.customCharacters[entry.customIndex] = name;
            } else {
                tournament.characterOverrides = tournament.characterOverrides || {};
                tournament.characterOverrides[entry.key] = name;
            }

            const updateMatchCharacterFields = match => {
                if (!match) return;
                ['p1Char', 'p2Char'].forEach(key => { if (match[key] === oldName) match[key] = name; });
                ['p1', 'p2'].forEach(side => { if (match.submissions && match.submissions[side] && match.submissions[side].char === oldName) match.submissions[side].char = name; });
                (match.games || []).forEach(game => {
                    if (game.p1Char === oldName) game.p1Char = name;
                    if (game.p2Char === oldName) game.p2Char = name;
                });
            };
            (tournament.groups || []).forEach(group => (group.matches || []).forEach(updateMatchCharacterFields));
            (tournament.playoffs || []).forEach(updateMatchCharacterFields);
            (tournament.knockout?.rounds || []).forEach(round => (round.matches || []).forEach(updateMatchCharacterFields));
            updateMatchCharacterFields(tournament.knockout?.thirdPlaceMatch);

            saveAndSync();
            renderSetup();
            renderPlayerPanel();
            showToast(`Zmieniono nazwę postaci: ${oldName} → ${name}`, 'success');
        }

        function renderBranding() {
            const branding = tournament.branding || {};
            const systemMode = branding.mode !== 'event';
            const values = systemMode ? {
                brandRomanNumeral: 'SYS',
                brandTitlePrefix: 'System zarządzania',
                brandTitleAccent: 'turniejem',
                brandSubtitle: 'PLATFORMA TURNIEJOWA'
            } : {
                brandRomanNumeral: branding.roman || 'XIII',
                brandTitlePrefix: `${branding.roman || 'XIII'} ${branding.title || 'Turniej'}`,
                brandTitleAccent: branding.accent || 'w Tekken 7',
                brandSubtitle: branding.subtitle || ''
            };
            Object.entries(values).forEach(([id, value]) => {
                const el = document.getElementById(id);
                if (el) el.textContent = value;
            });
            const inputs = { brandingRoman: branding.roman || 'XIII', brandingTitle: branding.title || 'Turniej', brandingAccent: branding.accent || 'w Tekken 7', brandingSubtitle: branding.subtitle || '' };
            Object.entries(inputs).forEach(([id, value]) => {
                const el = document.getElementById(id);
                if (el && document.activeElement !== el) el.value = value;
            });
            const eventButton = document.getElementById('btnBrandingEventMode');
            if (eventButton) {
                eventButton.disabled = tournament.status === 'setup';
                eventButton.title = eventButton.disabled ? 'Uruchom turniej, aby włączyć nagłówek aktualnego wydarzenia.' : 'Pokaż nagłówek aktualnego turnieju.';
                eventButton.classList.toggle('opacity-40', eventButton.disabled);
                eventButton.classList.toggle('cursor-not-allowed', eventButton.disabled);
                eventButton.classList.toggle('ring-1', !systemMode);
                eventButton.classList.toggle('ring-tekken-gold', !systemMode);
            }
            document.title = systemMode ? 'System zarządzania turniejem' : `${branding.roman || ''} ${branding.title || 'Turniej'} ${branding.accent || 'w Tekken 7'}`.trim();
        }

        function setBrandingMode(mode) {
            if (!isAdminLoggedIn) {
                showToast('Zmiana nagłówka jest dostępna wyłącznie dla organizatora.', 'error');
                return;
            }
            if (mode === 'event' && tournament.status === 'setup') {
                showToast('Nagłówek aktualnego turnieju można włączyć po rozpoczęciu turnieju.', 'warning');
                return;
            }
            if (!['system', 'event'].includes(mode)) return;
            tournament.branding = { ...(tournament.branding || {}), mode };
            saveAndSync();
            renderBranding();
            if (livePresentationWindow && !livePresentationWindow.closed) updateLivePresentationView();
            showToast(mode === 'system' ? 'Włączono nagłówek systemu zarządzania.' : 'Włączono nagłówek aktualnego turnieju.', 'success');
        }

        window.setBrandingMode = setBrandingMode;

        function saveBranding(e) {
            if (e) e.preventDefault();
            if (!isAdminLoggedIn) {
                showToast('Edycja nagłówka jest dostępna wyłącznie dla organizatora.', 'error');
                return;
            }
            tournament.branding = {
                mode: tournament.branding?.mode || 'system',
                roman: document.getElementById('brandingRoman').value.trim() || 'XIII',
                title: document.getElementById('brandingTitle').value.trim() || 'Turniej',
                accent: document.getElementById('brandingAccent').value.trim() || 'w Tekken 7',
                subtitle: document.getElementById('brandingSubtitle').value.trim()
            };
            saveAndSync();
            renderBranding();
            if (livePresentationWindow && !livePresentationWindow.closed) updateLivePresentationView();
            showToast('Zapisano nagłówek turnieju.', 'success');
        }

        function sendPlayerMessage(e) {
            if (e) e.preventDefault();
            if (!isAdminLoggedIn) {
                showToast('Wysyłanie wiadomości jest dostępne wyłącznie dla organizatora.', 'error');
                return;
            }
            const input = document.getElementById('organizerMessageInput');
            const message = (input?.value || '').trim();
            if (!message) return;
            tournament.messages = tournament.messages || [];
            tournament.messages.unshift({ id: `message_${Date.now()}`, text: message, createdAt: new Date().toISOString() });
            tournament.messages = tournament.messages.slice(0, 100);
            if (input) input.value = '';
            saveAndSync();
            renderOrganizerMessages();
            renderPlayerMessages();
            showToast('Wiadomość została wysłana do graczy.', 'success');
        }

        function formatMessageDate(value) {
            const date = value ? new Date(value) : null;
            if (!date || Number.isNaN(date.getTime())) return '';
            return date.toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
        }

        function renderOrganizerMessages() {
            const container = document.getElementById('organizerMessagesList');
            if (!container) return;
            const messages = tournament.messages || [];
            container.innerHTML = messages.length ? messages.map((message, index) => `
                <div class="bg-tekken-bg border border-tekken-cardBorder rounded-lg p-3 flex flex-wrap items-start justify-between gap-3">
                    <div class="min-w-0 flex-1">
                        <div class="text-[9px] text-tekken-gold font-bold uppercase mb-1">Wysłano ${escapeHTML(formatMessageDate(message.createdAt))}</div>
                        <p class="text-xs text-gray-200 whitespace-pre-wrap">${escapeHTML(message.text)}</p>
                    </div>
                    <button type="button" onclick="deleteOrganizerMessage(${index})" class="shrink-0 px-3 py-1.5 bg-rose-950/70 hover:bg-rose-800 border border-rose-700 rounded text-[10px] font-bold uppercase text-rose-200">Usuń wiadomość</button>
                </div>
            `).join('') : '<p class="text-[10px] text-gray-500">Nie wysłano jeszcze żadnych wiadomości.</p>';
        }

        function deleteOrganizerMessage(index) {
            if (!isAdminLoggedIn) {
                showToast('Tylko organizator może usuwać wiadomości.', 'error');
                return;
            }
            const messageIndex = Number(index);
            const messages = tournament.messages || [];
            if (!Number.isInteger(messageIndex) || messageIndex < 0 || messageIndex >= messages.length) return;
            const message = messages[messageIndex];
            const preview = String(message?.text || '').slice(0, 180);
            if (!window.confirm(`Czy na pewno usunąć tę wiadomość?\n\n${preview}`)) return;
            messages.splice(messageIndex, 1);
            tournament.messages = messages;
            saveAndSync();
            renderOrganizerMessages();
            renderPlayerMessages();
            showToast('Wiadomość została usunięta.', 'success');
        }

        function renderPlayerMessages() {
            const panel = document.getElementById('playerAnnouncements');
            const container = document.getElementById('playerMessagesList');
            if (!panel || !container) return;
            const messages = tournament.messages || [];
            panel.classList.toggle('hidden', !loggedPlayer || messages.length === 0);
            container.innerHTML = messages.length ? messages.map(message => `
                <article class="bg-tekken-bg border border-tekken-cardBorder rounded-lg p-3">
                    <div class="text-[9px] text-tekken-gold font-bold uppercase mb-1">${escapeHTML(formatMessageDate(message.createdAt))}</div>
                    <p class="text-sm text-gray-100 whitespace-pre-wrap">${escapeHTML(message.text)}</p>
                </article>
            `).join('') : '';
        }

                function setPlayerBracketVisibility(visible) {
            if (!requireAdminAction("zmieniać widoczność drabinki")) return;
            tournament.playerBracketVisible = !!visible;
            const btnOn = document.getElementById('btn-player-bracket-on');
            const btnOff = document.getElementById('btn-player-bracket-off');
            if (btnOn && btnOff) {
                if (visible) {
                    btnOn.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-black bg-tekken-cyan w-1/2";
                    btnOff.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                } else {
                    btnOff.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red w-1/2";
                    btnOn.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                }
            }
            saveAndSync();
            renderPlayerAllGroupsAndKnockout();
            showToast(`Podgląd drabinki w panelu gracza: ${visible ? 'WŁĄCZONY' : 'TYMCZASOWO UKRYTY'}`, 'info');
        }

        function setSelectedPlayerGroup(groupName) {
            selectedPlayerGroup = groupName || null;
            renderPlayerAllGroupsAndKnockout();
        }

        function setEnforceUniqueChars(enabled) {
            if (typeof isAdminLoggedIn === 'undefined' || !isAdminLoggedIn) {
                showToast('Tylko zalogowany organizator może zmieniać ustawienia postaci.', 'error');
                return;
            }
            tournament.enforceUniqueChars = !!enabled;
            const btnOn = document.getElementById('btn-char-rule-on');
            const btnOff = document.getElementById('btn-char-rule-off');
            if (btnOn && btnOff) {
                if (enabled) {
                    btnOn.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red w-1/2";
                    btnOff.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                } else {
                    btnOff.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red w-1/2";
                    btnOn.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                }
            }
            saveAndSync();
            renderApp();
            showToast(`Reguła unikalności postaci: ${enabled ? 'WŁĄCZONA' : 'WYŁĄCZONA'}`, "info");
        }

        function renderPlayerPanel() {
            const authSec = document.getElementById('playerAuthSection');
            const dashSec = document.getElementById('playerDashboardSection');
            const headerInfo = document.getElementById('playerAuthHeaderInfo');
            const loggedNickEl = document.getElementById('loggedPlayerNickname');

            if (!loggedPlayer) {
                const storedPlayerId = localStorage.getItem('loggedPlayerId');
                if (storedPlayerId && tournament.players) {
                    const found = tournament.players.find(p => p.id === storedPlayerId);
                    if (found) loggedPlayer = found;
                }
            }

            if (!loggedPlayer) {
                authSec.classList.remove('hidden');
                dashSec.classList.add('hidden');
                headerInfo.classList.add('hidden');
                updateRegistrationFormLockStatus();
                return;
            }

            authSec.classList.add('hidden');
            dashSec.classList.remove('hidden');
            headerInfo.classList.remove('hidden');
            loggedNickEl.textContent = loggedPlayer.name;
            renderPlayerMessages();

            const pendingNotice = document.getElementById('playerPendingNotice');
            const activeDash = document.getElementById('playerActiveDashboard');
            const elimSec = document.getElementById('playerEliminatedSection');

            const currentP = tournament.players.find(p => p.id === loggedPlayer.id || p.name === loggedPlayer.name);
            if (currentP) loggedPlayer = currentP;

            if (loggedPlayer.status === 'pending') {
                pendingNotice.classList.remove('hidden');
                activeDash.classList.add('hidden');
                elimSec.classList.add('hidden');
                return;
            }

            pendingNotice.classList.add('hidden');
            const elimStatus = getPlayerFinalStatus(loggedPlayer.name);

            if (elimStatus.isEliminated || elimStatus.isTop4) {
                elimSec.classList.remove('hidden');
                renderPlayerEliminationHeader(elimStatus);
            } else {
                elimSec.classList.add('hidden');
            }

            activeDash.classList.remove('hidden');
            renderPlayerCharacterPool();
            renderPlayerMatchesAndTable();
            renderPlayerAllGroupsAndKnockout();
        }

        function renderPlayerCharacterPool() {
            const container = document.getElementById('playerCharacterPoolGrid');
            const availCountEl = document.getElementById('playerAvailCharsCount');
            const totalCountEl = document.getElementById('playerTotalCharsCount');
            const noticeLabel = document.getElementById('charRuleNoticeLabel');
            if (!container || !loggedPlayer) return;

            const fullChars = getFullCharacterList();
            const used = getUsedCharactersForPlayer(loggedPlayer.name);
            const total = fullChars.length;
            const avail = tournament.enforceUniqueChars ? (total - used.length) : total;

            if (noticeLabel) {
                noticeLabel.textContent = tournament.enforceUniqueChars ? "(Wybór bez powtórzeń)" : "(Zasada unikalności wyłączona)";
            }

            if (availCountEl) availCountEl.textContent = avail;
            if (totalCountEl) totalCountEl.textContent = total;

            container.innerHTML = fullChars.map(char => {
                const isUsed = tournament.enforceUniqueChars && used.includes(char);
                if (isUsed) {
                    return `<span class="px-2 py-1 bg-rose-950/40 border border-rose-800/60 text-rose-400 text-[11px] font-bold rounded line-through opacity-60 flex items-center gap-1 cursor-not-allowed">
                        <i data-lucide="x" class="w-3 h-3"></i> ${char}
                    </span>`;
                } else {
                    return `<span class="px-2 py-1 bg-tekken-bg border border-tekken-cardBorder text-gray-200 text-[11px] font-bold rounded flex items-center gap-1">
                        <i data-lucide="check" class="w-3 h-3 text-emerald-400"></i> ${char}
                    </span>`;
                }
            }).join('');
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

        function getPlayerFinalStatus(playerName) {
            if (!tournament.knockout || !tournament.knockout.rounds || tournament.knockout.rounds.length === 0) {
                return { isEliminated: false, isTop4: false, place: 0 };
            }

            const rounds = tournament.knockout.rounds;
            const finalRound = rounds[rounds.length - 1];
            const finalMatch = finalRound ? finalRound.matches[0] : null;
            const thirdMatch = tournament.knockout.thirdPlaceMatch;

            if (finalMatch && finalMatch.played) {
                const winner1st = finalMatch.p1Score > finalMatch.p2Score ? finalMatch.p1 : finalMatch.p2;
                const loser2nd = finalMatch.p1Score > finalMatch.p2Score ? finalMatch.p2 : finalMatch.p1;
                
                if (playerName === winner1st) return { isEliminated: false, isTop4: true, place: 1 };
                if (playerName === loser2nd) return { isEliminated: false, isTop4: true, place: 2 };
            }

            if (thirdMatch && thirdMatch.played) {
                const winner3rd = thirdMatch.p1Score > thirdMatch.p2Score ? thirdMatch.p1 : thirdMatch.p2;
                const loser4th = thirdMatch.p1Score > thirdMatch.p2Score ? thirdMatch.p2 : thirdMatch.p1;

                if (playerName === winner3rd) return { isEliminated: false, isTop4: true, place: 3 };
                if (playerName === loser4th) return { isEliminated: false, isTop4: true, place: 4 };
            }

            let playedInKnockout = false;
            let lostInKnockout = false;

            rounds.forEach(r => {
                r.matches.forEach(m => {
                    if (m.p1 === playerName || m.p2 === playerName) {
                        playedInKnockout = true;
                        if (m.played) {
                            const winner = m.p1Score > m.p2Score ? m.p1 : m.p2;
                            if (winner !== playerName && r.name !== 'Półfinał') {
                                lostInKnockout = true;
                            }
                        }
                    }
                });
            });

            if (lostInKnockout) return { isEliminated: true, isTop4: false, place: 0 };

            if (tournament.groups && tournament.groups.length > 0 && !playedInKnockout) {
                const groupMatchesDone = tournament.groups.every(g => g.matches.every(m => m.played));
                if (groupMatchesDone) {
                    return { isEliminated: true, isTop4: false, place: 0 };
                }
            }

            return { isEliminated: false, isTop4: false, place: 0 };
        }

        function initSurveyRatingPills() {
            const orgContainer = document.getElementById('ratingOrgPills');
            const appContainer = document.getElementById('ratingAppPills');

            if (!orgContainer || !appContainer) return;

            const renderPills = (container, inputId, defaultVal = 10) => {
                container.innerHTML = Array.from({length: 10}, (_, i) => i + 1).map(num => `
                    <button type="button" onclick="selectRatingVal('${inputId}', ${num})" class="rating-pill id-${inputId}-${num} px-3 py-1.5 text-xs font-bold rounded border border-tekken-cardBorder bg-tekken-bg text-white ${num === defaultVal ? 'active' : ''}">
                        ${num}
                    </button>
                `).join('');
            };

            renderPills(orgContainer, 'surveyRatingOrg', 10);
            renderPills(appContainer, 'surveyRatingApp', 10);
        }

        function selectRatingVal(inputId, val) {
            document.getElementById(inputId).value = val;
            const buttons = document.querySelectorAll(`.rating-pill[class*="id-${inputId}"]`);
            buttons.forEach(btn => btn.classList.remove('active'));
            const target = document.querySelector(`.rating-pill.id-${inputId}-${val}`);
            if (target) target.classList.add('active');
        }

        function renderPlayerEliminationHeader(status) {
            const headerContainer = document.getElementById('playerCongratulationsHeader');
            const surveyForm = document.getElementById('surveyForm');
            const surveyThanks = document.getElementById('surveyThanksMsg');

            if (status.isTop4) {
                const medalIcon = status.place === 1 ? '🥇' : status.place === 2 ? '🥈' : status.place === 3 ? '🥉' : '';
                headerContainer.innerHTML = `
                    <h2 class="font-teko text-4xl text-tekken-gold uppercase tracking-wider">
                        ${medalIcon} Gratulujemy zajęcia ${status.place} miejsca!
                    </h2>
                `;
            } else {
                headerContainer.innerHTML = `
                    <h2 class="font-teko text-4xl text-tekken-cyan uppercase tracking-wider">Dziękujemy za wspólną grę!</h2>
                    <p class="text-sm text-gray-300 font-rajdhani">Dziękujemy za udział w turnieju. Mamy nadzieję, że dobrze się bawiłeś i zobaczymy się na kolejnej edycji!</p>
                `;
            }

            initSurveyRatingPills();

            if (loggedPlayer && loggedPlayer.votedSurvey) {
                surveyForm.classList.add('hidden');
                surveyThanks.classList.remove('hidden');
            } else {
                surveyForm.classList.remove('hidden');
                surveyThanks.classList.add('hidden');
            }
        }

        function submitPlayerSurvey(e) {
            e.preventDefault();
            if (!loggedPlayer) return;

            const orgVal = parseInt(document.getElementById('surveyRatingOrg').value) || 10;
            const appVal = parseInt(document.getElementById('surveyRatingApp').value) || 10;

            if (!tournament.surveys) tournament.surveys = [];
            tournament.surveys.push({ org: orgVal, app: appVal });

            const p = tournament.players.find(x => x.id === loggedPlayer.id || x.name === loggedPlayer.name);
            if (p) p.votedSurvey = true;
            loggedPlayer.votedSurvey = true;

            saveAndSync();
            renderPlayerPanel();
            renderSurveyAnalytics();
            showToast("Dziękujemy za oddanie głosu!", "success");
        }

        function renderSurveyAnalytics() {
            const orgText = document.getElementById('avgOrgRatingText');
            const appText = document.getElementById('avgAppRatingText');
            const totalText = document.getElementById('totalSurveyVotesText');

            if (!orgText || !appText || !totalText) return;

            const votes = tournament.surveys || [];
            if (votes.length === 0) {
                orgText.textContent = "0.0 / 10";
                appText.textContent = "0.0 / 10";
                totalText.textContent = "0";
                return;
            }

            const sumOrg = votes.reduce((acc, v) => acc + v.org, 0);
            const sumApp = votes.reduce((acc, v) => acc + v.app, 0);

            orgText.textContent = `${(sumOrg / votes.length).toFixed(1)} / 10`;
            appText.textContent = `${(sumApp / votes.length).toFixed(1)} / 10`;
            totalText.textContent = votes.length;
        }

        function renderPlayerMatchesAndTable() {
            const matchesContainer = document.getElementById('playerMatchesList');
            const groupTableContainer = document.getElementById('playerGroupTableContainer');
            const playerThirdContainer = document.getElementById('playerThirdPlaceContainer');
            const playerThirdBody = document.getElementById('playerThirdPlaceTableBody');
            const grNameHeader = document.getElementById('playerGroupNameHeader');

            if (!matchesContainer || !groupTableContainer) return;

            let myGroup = null;
            if (tournament.groups) {
                myGroup = tournament.groups.find(g => g.players.some(p => p.name === loggedPlayer.name));
            }

            if (grNameHeader) {
                grNameHeader.textContent = myGroup ? `Twoja Grupa: ${myGroup.name}` : '';
            }

            if (myGroup) {
                let sorted = [...myGroup.players].sort((a, b) => sortPlayersInGroup(a, b, myGroup));
                groupTableContainer.innerHTML = `
                    <div class="overflow-x-auto">
                        <table class="w-full text-left text-xs font-rajdhani">
                            <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                <tr>
                                    <th class="py-2 px-2">#</th>
                                    <th class="py-2 px-2">Gracz</th>
                                    <th class="py-2 px-2 text-center">Ranga</th>
                                    <th class="py-2 px-2 text-center">M</th>
                                    <th class="py-2 px-2 text-center">Z</th>
                                    <th class="py-2 px-2 text-center">P</th>
                                    <th class="py-2 px-2 text-center">R+</th>
                                    <th class="py-2 px-2 text-center">R-</th>
                                    <th class="py-2 px-2 text-center">(+/-)</th>
                                    <th class="py-2 px-2 text-center text-tekken-gold">Pkt</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-tekken-cardBorder font-semibold">
                                ${sorted.map((p, idx) => `
                                    <tr class="${p.name === loggedPlayer.name ? 'bg-tekken-cyan/20 font-bold' : idx < 2 ? 'bg-tekken-cyan/5' : ''}">
                                        <td class="py-2 px-2 text-tekken-gold">${idx + 1}</td>
                                        <td class="py-2 px-2 text-white flex items-center justify-between">
                                            <span class="truncate">${p.name}</span>
                                            ${idx < 2 ? '<span class="text-[8px] bg-tekken-cyan text-black px-1 rounded uppercase font-bold">AWANS</span>' : ''}
                                        </td>
                                        <td class="py-2 px-2 text-center">${getPlayerRankBadgeHTML(p.rank)}</td>
                                        <td class="py-2 px-2 text-center">${p.wins + p.losses}</td>
                                        <td class="py-2 px-2 text-center text-emerald-400">${p.wins}</td>
                                        <td class="py-2 px-2 text-center text-rose-400">${p.losses}</td>
                                        <td class="py-2 px-2 text-center text-gray-300">${p.roundsWon}</td>
                                        <td class="py-2 px-2 text-center text-gray-300">${p.roundsLost}</td>
                                        <td class="py-2 px-2 text-center ${p.diff > 0 ? 'text-emerald-400' : p.diff < 0 ? 'text-rose-400' : ''}">${p.diff > 0 ? '+' + p.diff : p.diff}</td>
                                        <td class="py-2 px-2 text-center text-tekken-gold font-bold">${p.points}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                `;
            } else {
                groupTableContainer.innerHTML = `<div class="text-xs text-gray-500 py-2">Faza grupowa nie została jeszcze rozpoczęta.</div>`;
            }

            // Render Small 3rd Place Table in Player Panel
            if (tournament.enableThirdPlaceTable && tournament.groups && tournament.groups.length > 0 && playerThirdContainer && playerThirdBody) {
                const thirdStandings = getThirdPlaceStandings();
                if (thirdStandings.length > 0) {
                    playerThirdContainer.classList.remove('hidden');
                    const gCount = tournament.groups.length;
                    const autoQual = gCount * 2;
                    let targetPower = 4;
                    if (autoQual > 4 && autoQual <= 8) targetPower = 8;
                    else if (autoQual > 8 && autoQual <= 16) targetPower = 16;
                    else if (autoQual > 16) targetPower = 32;

                    const needed3rd = Math.max(0, targetPower - autoQual);

                    playerThirdBody.innerHTML = `
                        <table class="w-full text-left text-[11px] font-rajdhani">
                            <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                <tr>
                                    <th class="py-1 px-1">#</th>
                                    <th class="py-1 px-1">Gracz</th>
                                    <th class="py-1 px-1">Gr.</th>
                                    <th class="py-1 px-1 text-center">Z-P</th>
                                    <th class="py-1 px-1 text-center">(+/-)</th>
                                    <th class="py-1 px-1 text-center text-tekken-gold">Pkt</th>
                                    <th class="py-1 px-1 text-center">Status</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-tekken-cardBorder font-semibold">
                                ${thirdStandings.map((p, idx) => {
                                    const status = getThirdPlacePlayerStatus(p.name, idx, needed3rd, thirdStandings);
                                    const isMe = p.name === loggedPlayer.name;
                                    const isQual = status.label === 'AWANS';
                                    return `
                                        <tr class="${isMe ? 'bg-tekken-cyan/20 font-bold' : isQual ? 'bg-tekken-gold/10' : status.label === 'BARAŻ' ? 'bg-rose-950/20' : ''}">
                                            <td class="py-1 px-1 text-tekken-gold">${idx + 1}</td>
                                            <td class="py-1 px-1 text-white font-bold truncate">${p.name}</td>
                                            <td class="py-1 px-1 text-tekken-cyan font-bold">${p.groupLetter}</td>
                                            <td class="py-1 px-1 text-center">${p.wins}-${p.losses}</td>
                                            <td class="py-1 px-1 text-center ${p.diff > 0 ? 'text-emerald-400' : p.diff < 0 ? 'text-rose-400' : ''}">${p.diff > 0 ? '+' + p.diff : p.diff}</td>
                                            <td class="py-1 px-1 text-center text-tekken-gold font-bold">${p.points}</td>
                                            <td class="py-1 px-1 text-center"><span class="text-[8px] font-bold px-1.5 py-0.5 rounded border uppercase ${status.className}">${status.label}</span></td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    `;
                } else {
                    playerThirdContainer.classList.add('hidden');
                }
            } else if (playerThirdContainer) {
                playerThirdContainer.classList.add('hidden');
            }

            let myMatches = [];

            if (tournament.playoffs) {
                tournament.playoffs.forEach((m, poIdx) => {
                    if (m.p1 === loggedPlayer.name || m.p2 === loggedPlayer.name) {
                        myMatches.push({ type: 'playoff', poIdx, match: m, roundName: 'Mecz Barażowy' });
                    }
                });
            }

            if (tournament.groups) {
                tournament.groups.forEach((g, gIdx) => {
                    g.matches.forEach((m, mIdx) => {
                        if (m.p1 === loggedPlayer.name || m.p2 === loggedPlayer.name) {
                            myMatches.push({ type: 'group', gIdx, mIdx, match: m, roundName: g.name });
                        }
                    });
                });
            }

            if (tournament.knockout && tournament.knockout.rounds) {
                tournament.knockout.rounds.forEach((r, rIdx) => {
                    const isRestrictedRound = (r.name === 'Półfinał' || r.name === 'Finał');
                    r.matches.forEach((m, mIdx) => {
                        if (m.p1 === loggedPlayer.name || m.p2 === loggedPlayer.name) {
                            myMatches.push({ type: 'knockout', rIdx, mIdx, match: m, roundName: r.name, restricted: isRestrictedRound });
                        }
                    });
                });
            }

            if (tournament.knockout && tournament.knockout.thirdPlaceMatch) {
                const tm = tournament.knockout.thirdPlaceMatch;
                if (tm.p1 === loggedPlayer.name || tm.p2 === loggedPlayer.name) {
                    myMatches.push({ type: 'thirdPlace', rIdx: '3rd', mIdx: 0, match: tm, roundName: 'Mecz o 3. Miejsce', restricted: true });
                }
            }

            if (myMatches.length === 0) {
                matchesContainer.innerHTML = `<div class="text-gray-500 text-sm font-rajdhani text-center py-6">Brak aktywnych meczy dla Twojego konta.</div>`;
                return;
            }

            matchesContainer.innerHTML = myMatches.map(item => {
                const m = item.match;
                const isP1 = m.p1 === loggedPlayer.name;
                const opponentName = isP1 ? m.p2 : m.p1;
                const opponentDisplay = getMatchPlayerDisplayName(opponentName, item.type, item.rIdx, item.mIdx, isP1 ? 'p2' : 'p1');

                const mySub = isP1 ? m.submissions?.p1 : m.submissions?.p2;
                const oppSub = isP1 ? m.submissions?.p2 : m.submissions?.p1;

                let statusText = '';
                let statusBadge = '';
                let detailsHTML = '';

                let gamesBreakdownHTML = '';
                if (m.games && m.games.length > 0) {
                    const playedGames = m.games.filter(g => g.played);
                    if (playedGames.length > 0) {
                        gamesBreakdownHTML = `
                            <div class="mt-3 pt-2 border-t border-tekken-cardBorder space-y-1.5 font-rajdhani">
                                <div class="text-xs text-tekken-gold font-bold uppercase tracking-wider text-center">Rozegrane pojedynki w serii (${m.p1} vs ${m.p2}):</div>
                                ${playedGames.map((g) => `
                                    <div class="grid grid-cols-3 items-center text-xs bg-tekken-darkBlue/80 px-3 py-1.5 rounded border border-tekken-cardBorder/60">
                                        <span class="text-tekken-cyan font-bold text-left truncate">${g.p1Char || '—'}</span>
                                        <span class="text-tekken-gold font-mono font-bold text-center">${g.p1} : ${g.p2}</span>
                                        <span class="text-tekken-cyan font-bold text-right truncate">${g.p2Char || '—'}</span>
                                    </div>
                                `).join('')}
                            </div>
                        `;
                    }
                }

                if (m.played) {
                    statusText = 'Zatwierdzony Wynik';
                    statusBadge = 'bg-emerald-950 border-emerald-500 text-emerald-400';
                    const myFinalScore = isP1 ? m.p1Score : m.p2Score;
                    const oppFinalScore = isP1 ? m.p2Score : m.p1Score;
                    const myFinalChar = isP1 ? m.p1Char : m.p2Char;
                    const oppFinalChar = isP1 ? m.p2Char : m.p1Char;

                    detailsHTML = `
                        <div class="text-xs text-emerald-300 font-bold bg-emerald-950/40 p-2.5 rounded border border-emerald-800/60 mt-2 font-rajdhani">
                            ✓ Wynik meczu: ${loggedPlayer.name} (${myFinalScore}${myFinalChar ? ' - postać: ' + myFinalChar : ''}) vs ${opponentDisplay} (${oppFinalScore}${oppFinalChar ? ' - postać: ' + oppFinalChar : ''})
                        </div>
                        ${gamesBreakdownHTML}
                    `;
                } else if (mySub && oppSub && m.status === 'orange') {
                    statusText = '⚠️ Niezgodność Wyników!';
                    statusBadge = 'bg-rose-950 border-rose-500 text-rose-300 animate-pulse';

                    detailsHTML = `
                        <div class="space-y-1.5 text-xs bg-rose-950/30 p-2.5 rounded border border-rose-800/80 mt-2 font-rajdhani">
                            <div class="text-rose-300 font-bold flex items-center gap-1">
                                <i data-lucide="alert-triangle" class="w-4 h-4 text-rose-400"></i> Wyryto rozbieżność w zgłoszeniach graczy!
                            </div>
                            <div class="text-gray-300">
                                <span class="text-tekken-cyan font-bold">Twoje zgłoszenie:</span> Ty (${isP1 ? mySub.scoreP1 : mySub.scoreP2}) : Przeciwnik (${isP1 ? mySub.scoreP2 : mySub.scoreP1}) | Postać: <span class="text-white font-bold">${mySub.char}</span>
                            </div>
                            <div class="text-amber-300 bg-amber-950/40 p-1.5 rounded border border-amber-800/50">
                                <span class="font-bold uppercase">Zgłoszenie przeciwnika (${opponentDisplay}):</span> Ty (${isP1 ? oppSub.scoreP1 : oppSub.scoreP2}) : Przeciwnik (${isP1 ? oppSub.scoreP2 : oppSub.scoreP1}) | Postać przeciwnika: <span class="text-white font-bold">${oppSub.char}</span>
                            </div>
                            <div class="text-[10px] text-gray-400 italic">Możesz poprawić swoje zgłoszenie przyciskiem obok lub zgłosić sprawę organizatorowi.</div>
                        </div>
                        ${gamesBreakdownHTML}
                    `;
                } else if (mySub && !oppSub) {
                    statusText = 'Wynik przesłany (oczekuje)';
                    statusBadge = 'bg-orange-950 border-orange-500 text-orange-300';

                    detailsHTML = `
                        <div class="text-xs text-orange-200 bg-orange-950/30 p-2 rounded border border-orange-800/60 mt-2 font-rajdhani">
                            ⏳ Przesłano wynik: Ty (${isP1 ? mySub.scoreP1 : mySub.scoreP2}) : Przeciwnik (${isP1 ? mySub.scoreP2 : mySub.scoreP1}) | Postać: <span class="text-white font-bold">${mySub.char}</span>. Oczekiwanie na zgłoszenie drugiego gracza.
                        </div>
                        ${gamesBreakdownHTML}
                    `;
                } else if (!mySub && oppSub) {
                    statusText = 'Przeciwnik przesłał wynik';
                    statusBadge = 'bg-yellow-950 border-yellow-500 text-yellow-300';

                    detailsHTML = `
                        <div class="text-xs text-yellow-200 bg-yellow-950/30 p-2 rounded border border-yellow-800/60 mt-2 font-rajdhani">
                            ℹ️ Przeciwnik przesłał już swoje zgłoszenie. Wprowadź własny wynik niezależnie — szczegóły zgłoszenia zostaną ujawnione dopiero po Twoim zgłoszeniu.
                        </div>
                        ${gamesBreakdownHTML}
                    `;
                } else {
                    statusText = 'Oczekuje na wynik';
                    statusBadge = 'bg-red-950 border-red-500 text-red-400';
                    detailsHTML = gamesBreakdownHTML;
                }

                const canSubmit = !m.played && !item.restricted;
                const btnText = mySub ? 'Zmień Wynik' : 'Wprowadź Wynik';

                return `
                    <div class="bg-tekken-bg border border-tekken-cardBorder rounded-xl p-4 flex flex-col justify-between gap-2">
                        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                            <div class="space-y-1">
                                <div class="flex items-center gap-2">
                                    <span class="text-xs font-teko text-tekken-cyan uppercase tracking-wider">${item.roundName}</span>
                                    <span class="text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${statusBadge}">${statusText}</span>
                                </div>
                                <div class="font-rajdhani font-bold text-lg text-white">
                                    Mecz #${m.globalNum}: <span class="text-tekken-red">${loggedPlayer.name}</span> vs <span class="text-tekken-cyan">${opponentDisplay}</span>
                                </div>
                                ${item.restricted ? `<div class="text-[10px] text-tekken-gold font-bold">* Wyniki półfinałów i finałów wprowadza wyłącznie organizator.</div>` : ''}
                            </div>

                            <div>
                                ${canSubmit ? `
                                    <button type="button" onclick="openPlayerSubmitModal('${item.type}', ${item.gIdx ?? item.rIdx ?? item.poIdx}, ${item.mIdx ?? 0})" class="tekken-btn-gold px-4 py-2 rounded text-xs font-rajdhani font-bold uppercase tracking-wider">
                                        <i data-lucide="edit-3" class="w-4 h-4 inline mr-1"></i> ${btnText}
                                    </button>
                                ` : ''}
                            </div>
                        </div>
                        ${detailsHTML}
                    </div>
                `;
            }).join('');
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

        function renderPlayerAllGroupsAndKnockout() {
            const groupsContainer = document.getElementById('playerAllGroupsContainer');
            const groupMatchesContainer = document.getElementById('playerSelectedGroupMatches');
            const bracketContainer = document.getElementById('playerKnockoutBracketContainer');
            const bracketSection = document.getElementById('playerBracketSection');
            const groupSelect = document.getElementById('playerGroupSelect');
            const groups = tournament.groups || [];

            if (!groups.length) {
                if (groupSelect) {
                    groupSelect.innerHTML = '<option value="">Brak grup</option>';
                    groupSelect.disabled = true;
                }
                if (groupsContainer) groupsContainer.innerHTML = '<div class="text-xs text-gray-500 py-4">Faza grupowa nie została jeszcze rozpoczęta.</div>';
                if (groupMatchesContainer) groupMatchesContainer.innerHTML = '';
            } else {
                if (groupSelect) {
                    const ownGroup = loggedPlayer ? groups.find(g => (g.players || []).some(p => p.name === loggedPlayer.name)) : null;
                    if (!selectedPlayerGroup || !groups.some(g => g.name === selectedPlayerGroup)) {
                        selectedPlayerGroup = ownGroup ? ownGroup.name : groups[0].name;
                    }
                    groupSelect.disabled = false;
                    groupSelect.innerHTML = groups.map(g => `
                        <option value="${g.name}" ${g.name === selectedPlayerGroup ? 'selected' : ''}>${g.name}${ownGroup && ownGroup.name === g.name ? ' — Twoja grupa' : ''}</option>
                    `).join('');
                }

                const selectedGroup = groups.find(g => g.name === selectedPlayerGroup) || groups[0];
                if (selectedGroup) {
                    const sorted = [...(selectedGroup.players || [])].sort((a, b) => sortPlayersInGroup(a, b, selectedGroup));
                    if (groupsContainer) {
                        groupsContainer.innerHTML = `
                            <div class="player-group-card rounded-2xl p-4 md:p-5 space-y-4">
                                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-tekken-cardBorder pb-3">
                                    <div>
                                        <h4 class="font-teko text-3xl text-tekken-cyan uppercase tracking-wider">${selectedGroup.name}</h4>
                                        <p class="text-[10px] text-gray-400 font-bold uppercase">Tabela grupowa • ${selectedGroup.players.length} uczestników</p>
                                    </div>
                                    <span class="text-[10px] px-3 py-1 rounded-full border border-tekken-cyan/40 bg-tekken-cyan/10 text-tekken-cyan font-bold uppercase">${selectedGroup.players.filter(p => p.wins + p.losses > 0).length} aktywnych</span>
                                </div>
                                <div class="overflow-x-auto">
                                    <table class="w-full min-w-[760px] text-left text-xs font-rajdhani">
                                        <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                            <tr>
                                                <th class="py-2 px-2">#</th>
                                                <th class="py-2 px-2">Gracz</th>
                                                <th class="py-2 px-2 text-center">Ranga</th>
                                                <th class="py-2 px-2 text-center">M</th>
                                                <th class="py-2 px-2 text-center">Z</th>
                                                <th class="py-2 px-2 text-center">P</th>
                                                <th class="py-2 px-2 text-center">R+</th>
                                                <th class="py-2 px-2 text-center">R-</th>
                                                <th class="py-2 px-2 text-center">(+/-)</th>
                                                <th class="py-2 px-2 text-center text-tekken-gold">Pkt</th>
                                            </tr>
                                        </thead>
                                        <tbody class="divide-y divide-tekken-cardBorder font-semibold">
                                            ${sorted.map((p, idx) => `
                                                <tr class="${loggedPlayer && p.name === loggedPlayer.name ? 'bg-tekken-cyan/20' : idx < 2 ? 'bg-tekken-cyan/5' : ''}">
                                                    <td class="py-2.5 px-2 text-tekken-gold font-teko text-lg">${idx + 1}</td>
                                                    <td class="py-2.5 px-2 text-white font-bold">${p.name}${loggedPlayer && p.name === loggedPlayer.name ? ' <span class="text-[9px] text-tekken-cyan ml-1">(TY)</span>' : ''}${idx < 2 ? '<span class="ml-2 text-[8px] bg-tekken-cyan text-black px-1.5 py-0.5 rounded font-bold uppercase">AWANS</span>' : ''}</td>
                                                    <td class="py-2.5 px-2 text-center">${getPlayerRankBadgeHTML(p.rank)}</td>
                                                    <td class="py-2.5 px-2 text-center text-gray-200">${p.wins + p.losses}</td>
                                                    <td class="py-2.5 px-2 text-center text-emerald-400 font-bold">${p.wins}</td>
                                                    <td class="py-2.5 px-2 text-center text-rose-400 font-bold">${p.losses}</td>
                                                    <td class="py-2.5 px-2 text-center text-gray-200">${p.roundsWon}</td>
                                                    <td class="py-2.5 px-2 text-center text-gray-200">${p.roundsLost}</td>
                                                    <td class="py-2.5 px-2 text-center ${p.diff > 0 ? 'text-emerald-400' : p.diff < 0 ? 'text-rose-400' : 'text-gray-300'}">${p.diff > 0 ? '+' + p.diff : p.diff}</td>
                                                    <td class="py-2.5 px-2 text-center text-tekken-gold font-bold text-sm">${p.points}</td>
                                                </tr>
                                            `).join('')}
                                        </tbody>
                                    </table>
                                </div>
                                <p class="text-[10px] text-gray-500">M — mecze, Z — zwycięstwa, P — porażki, R+ / R- — rundy zdobyte / stracone.</p>
                            </div>
                        `;
                    }

                    if (groupMatchesContainer) {
                        const rounds = selectedGroup.rounds || [];
                        if (!rounds.length) {
                            groupMatchesContainer.innerHTML = '<div class="text-xs text-gray-500 py-3">Brak rozpisanych kolejek w tej grupie.</div>';
                        } else {
                            groupMatchesContainer.innerHTML = `
                                <div class="space-y-3">
                                    <div class="flex items-center justify-between gap-3 border-b border-tekken-cardBorder pb-2">
                                        <h4 class="font-teko text-2xl text-white uppercase">Mecze grupy ${selectedGroup.name}</h4>
                                        <span class="text-[10px] text-gray-500 font-bold uppercase">Widoczne są wyłącznie zatwierdzone wyniki</span>
                                    </div>
                                    <div class="grid grid-cols-1 xl:grid-cols-2 gap-3">
                                        ${rounds.map(r => `
                                            <div class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-3 space-y-2">
                                                <div class="flex justify-between items-center border-b border-tekken-cardBorder pb-2">
                                                    <span class="font-teko text-xl text-tekken-gold uppercase">Kolejka ${r.roundNum}</span>
                                                    ${r.pausePlayer ? `<span class="text-[10px] text-gray-400">Pauzuje: <b class="text-tekken-cyan">${r.pausePlayer}</b></span>` : ''}
                                                </div>
                                                <div class="space-y-2">
                                                    ${(r.matches || []).map(m => `
                                                        <div class="player-group-match rounded-lg px-3 py-2.5 flex items-center gap-2">
                                                            <div class="min-w-0 flex-1 text-right">
                                                                <div class="text-xs font-bold text-white truncate">${m.p1}</div>
                                                                ${m.played && m.p1Char ? `<div class="text-[9px] text-tekken-cyan">${m.p1Char}</div>` : ''}
                                                            </div>
                                                            <div class="shrink-0 text-center min-w-[68px]">
                                                                <div class="font-teko text-xl font-bold ${m.played ? 'text-tekken-gold' : 'text-gray-400'}">${m.played ? `${m.p1Score} : ${m.p2Score}` : `M#${m.globalNum}`}</div>
                                                                <div class="text-[8px] font-bold uppercase ${m.played ? 'text-emerald-400' : 'text-gray-500'}">${m.played ? 'Zatwierdzony' : 'Oczekuje'}</div>
                                                            </div>
                                                            <div class="min-w-0 flex-1">
                                                                <div class="text-xs font-bold text-white truncate">${m.p2}</div>
                                                                ${m.played && m.p2Char ? `<div class="text-[9px] text-tekken-cyan">${m.p2Char}</div>` : ''}
                                                            </div>
                                                        </div>
                                                    `).join('')}
                                                </div>
                                            </div>
                                        `).join('')}
                                    </div>
                                </div>
                            `;
                        }
                    }
                }
            }

            const canShowBracket = tournament.playerBracketVisible !== false;
            if (bracketSection) bracketSection.classList.toggle('hidden', !canShowBracket);
            if (bracketContainer && canShowBracket) {
                if (!tournament.knockout || !tournament.knockout.rounds || tournament.knockout.rounds.length === 0) {
                    bracketContainer.innerHTML = '<div class="w-full text-xs text-gray-500">Drabinka pucharowa nie została jeszcze utworzona.</div>';
                } else {
                    bracketContainer.innerHTML = renderBracketTreeHTML(true);
                    scheduleBracketConnectorDraw(bracketContainer);
                }
            } else if (bracketContainer) {
                bracketContainer.innerHTML = '';
            }
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

        function openPlayerSubmitModal(type, idx1, idx2) {
            let m = null;
            if (type === 'group') m = tournament.groups[idx1].matches[idx2];
            else if (type === 'knockout') m = tournament.knockout.rounds[idx1].matches[idx2];
            else if (type === 'playoff') m = tournament.playoffs[idx1];

            if (!m) return;
            playerSubmitMatchTarget = { type, idx1, idx2, match: m };

            const isP1 = m.p1 === loggedPlayer.name;
            const oppName = isP1 ? m.p2 : m.p1;
            const oppDisplay = getMatchPlayerDisplayName(oppName, type, idx1, idx2, isP1 ? 'p2' : 'p1');

            document.getElementById('pModalMatchTitle').textContent = `MECZ #${m.globalNum}: ${loggedPlayer.name} VS ${oppDisplay}`;
            document.getElementById('pModalMyName').textContent = loggedPlayer.name + " (Ty)";
            document.getElementById('pModalOpponentName').textContent = oppDisplay;

            const existingSub = isP1 ? m.submissions?.p1 : m.submissions?.p2;

            if (existingSub) {
                document.getElementById('pModalMyScore').value = isP1 ? existingSub.scoreP1 : existingSub.scoreP2;
                document.getElementById('pModalOpponentScore').value = isP1 ? existingSub.scoreP2 : existingSub.scoreP1;
                populateCharacterSelect('pModalMyChar', loggedPlayer.name, existingSub.char || "");
            } else {
                document.getElementById('pModalMyScore').value = "4";
                document.getElementById('pModalOpponentScore').value = "0";
                populateCharacterSelect('pModalMyChar', loggedPlayer.name);
            }

            document.getElementById('playerSubmitModal').classList.remove('hidden');
        }

        function closePlayerSubmitModal() {
            document.getElementById('playerSubmitModal').classList.add('hidden');
            playerSubmitMatchTarget = null;
        }

        function submitPlayerMatchResult(e) {
            e.preventDefault();
            if (!playerSubmitMatchTarget || !loggedPlayer) return;

            const myScore = parseInt(document.getElementById('pModalMyScore').value);
            const oppScore = parseInt(document.getElementById('pModalOpponentScore').value);
            const myChar = document.getElementById('pModalMyChar').value;

            if (isNaN(myScore) || isNaN(oppScore)) {
                showToast("Wprowadź poprawne cyfry dla wyniku!", "error");
                return;
            }

            const isValidFT4 = (myScore === 4 && oppScore >= 0 && oppScore < 4) || (oppScore === 4 && myScore >= 0 && myScore < 4);
            if (!isValidFT4) {
                showToast("Niedozwolony wynik! Dokładnie jeden z graczy musi zdobyć 4 punkty (FT4), a drugi mniej (0-3). Remis jest niedozwolony.", "error");
                return;
            }

            if (tournament.enforceUniqueChars !== false && !myChar) {
                showToast("Wybierz postać, którą grałeś(aś)!", "error");
                return;
            }

            const m = playerSubmitMatchTarget.match;
            const isP1 = m.p1 === loggedPlayer.name;

            if (!m.submissions) m.submissions = {};

            if (isP1) {
                m.submissions.p1 = { scoreP1: myScore, scoreP2: oppScore, char: myChar };
            } else {
                m.submissions.p2 = { scoreP1: oppScore, scoreP2: myScore, char: myChar };
            }

            evaluateMatchSubmissions(m);

            if (playerSubmitMatchTarget.type === 'group') {
                const g = tournament.groups[playerSubmitMatchTarget.idx1];
                if (g) {
                    g.rounds.forEach(r => {
                        r.matches.forEach(rm => {
                            if (rm.globalNum === m.globalNum) {
                                Object.assign(rm, m);
                            }
                        });
                    });
                }
                updateGroupStandings();
                renderGroups();
            } else if (playerSubmitMatchTarget.type === 'knockout') {
                updateKnockoutProgression();
            } else if (playerSubmitMatchTarget.type === 'playoff') {
                renderGroups();
            }

            saveAndSync();
            closePlayerSubmitModal();
            renderPlayerPanel();
            showToast("Przesłano wynik meczu!", "success");
        }

        function evaluateMatchSubmissions(m) {
            const subP1 = m.submissions?.p1;
            const subP2 = m.submissions?.p2;

            if (!subP1 && !subP2) {
                m.status = 'red';
                return;
            }

            if (subP1 && subP2) {
                if (subP1.scoreP1 === subP2.scoreP1 && subP1.scoreP2 === subP2.scoreP2) {
                    m.p1Score = subP1.scoreP1;
                    m.p2Score = subP2.scoreP2;
                    m.p1Char = subP1.char;
                    m.p2Char = subP2.char;
                    m.played = true;
                    m.status = 'green';
                } else {
                    m.status = 'orange';
                }
            } else {
                m.status = 'orange';
            }
        }

        function getMatchPlayerDisplayName(rawName, type, rIdx, mIdx, slotSide = 'p1') {
            if (rawName && rawName !== 'BYE' && rawName !== 'Oczekiwanie...' && rawName !== 'Oczekiwany') {
                return rawName;
            }

            // Slot P1 i P2 w kolejnej rundzie pochodzą z dwóch RÓŻNYCH meczów poprzedniej rundy.
            // Dla meczu o 3. miejsce P1/P2 to przegrani odpowiednio pierwszego i drugiego półfinału.
            const sideIndex = slotSide === 'p2' ? 1 : 0;
            if (type === 'thirdPlace' || rIdx === '3rd') {
                const semiRound = tournament.knockout?.rounds?.find(r => r.name === 'Półfinał');
                const sourceSemi = semiRound?.matches?.[sideIndex];
                if (sourceSemi && Number.isFinite(Number(sourceSemi.globalNum))) {
                    return `Przegrany meczu #${sourceSemi.globalNum}`;
                }
                return 'Przegrany półfinału';
            }

            if (typeof rIdx === 'number' && rIdx > 0 && tournament.knockout?.rounds?.[rIdx - 1]) {
                const prevRound = tournament.knockout.rounds[rIdx - 1];
                const sourceMatchIndex = (mIdx * 2) + sideIndex;
                const sourceMatch = prevRound.matches?.[sourceMatchIndex];
                if (sourceMatch && Number.isFinite(Number(sourceMatch.globalNum))) {
                    return `Wygrany meczu #${sourceMatch.globalNum}`;
                }
            }

            return 'Oczekuje na awans';
        }

        function getPlayerRankBadgeHTML(rank) {
            if (rank === 0 || rank === '0' || rank === null || rank === undefined) {
                return '<span class="text-[10px] text-tekken-cyan bg-tekken-cyan/10 border border-tekken-cyan/30 px-1.5 py-0.5 rounded font-bold uppercase">DEBIUT</span>';
            }
            return `<span class="text-[10px] text-tekken-gold bg-tekken-gold/10 border border-tekken-gold/30 px-1.5 py-0.5 rounded font-bold uppercase">#${rank}</span>`;
        }

        function getPlayerRankByNickname(name) {
            if (!name || name === "BYE" || name.includes("Wygrany") || name.includes("Przegrany")) return null;
            const p = tournament.players.find(x => x.name === name);
            return p ? p.rank : null;
        }

        const DB_NAME = 'TekkenTournamentDB';
        const DB_VERSION = 1;
        let db = null;

        function initDatabase() {
            return new Promise((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, DB_VERSION);
                req.onupgradeneeded = (e) => {
                    const dbInstance = e.target.result;
                    if (!dbInstance.objectStoreNames.contains('store')) {
                        dbInstance.createObjectStore('store', { keyPath: 'id' });
                    }
                };
                req.onsuccess = (e) => { db = e.target.result; resolve(db); };
                req.onerror = (e) => reject(e);
            });
        }

        async function saveToDB() {
            if (!db) return;
            const tx = db.transaction('store', 'readwrite');
            tx.objectStore('store').put({ id: 'current_tournament', data: tournament });
        }

        async function loadFromDB() {
            if (!db) return null;
            return new Promise((resolve) => {
                const tx = db.transaction('store', 'readonly');
                const req = tx.objectStore('store').get('current_tournament');
                req.onsuccess = () => resolve(req.result ? req.result.data : null);
                req.onerror = () => resolve(null);
            });
        }

        window.onload = async function() {
            if (window.lucide && lucide.createIcons) lucide.createIcons();
            try {
                await initDatabase();
                const dbData = await loadFromDB();
                if (dbData) {
                    normalizeTournamentData(dbData);
                    tournament = dbData;
                } else {
                    loadFromLocalStorage();
                }
            } catch (e) {
                loadFromLocalStorage();
            }

            initFirebase();
            renderApp();
            setAppRole('player');

            const liveMenu = document.getElementById('livePresentationMenu');
            if (liveMenu) {
                liveMenu.addEventListener('mouseenter', () => clearTimeout(liveMenuAutoHideTimeout));
                liveMenu.addEventListener('mouseleave', () => {
                    if (isLivePresentationMode) scheduleLiveMenuAutoHide();
                });
            }

            window.addEventListener('storage', (e) => {
                if (e.key === 'tekken7_tournament') {
                    loadFromLocalStorage();
                    renderApp();
                }
            });
        };

        function saveAndSync() {
            localStorage.setItem('tekken7_tournament', JSON.stringify(tournament));
            saveToDB();
            if (isFirebaseConnected && firebaseDb) {
                firebaseDb.ref('tournament_data').set(tournament);
            }
            bc.postMessage({ type: 'UPDATE_TOURNAMENT', data: tournament });
            if (livePresentationWindow && !livePresentationWindow.closed) updateLivePresentationView();
        }

        function loadFromLocalStorage() {
            const saved = localStorage.getItem('tekken7_tournament');
            if (saved) {
                try {
                    const parsed = JSON.parse(saved);
                    normalizeTournamentData(parsed);
                    tournament = parsed;
                } catch(e) {}
            }
        }

        function getGroupLetters(num) {
            const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
            const letters = [];
            for (let i = 0; i < num; i++) letters.push(alphabet[i] || `G${i+1}`);
            return letters;
        }

        function switchTab(tabId) {
            if (tabId !== 'live' && isLivePresentationMode) stopLivePresentation();
            ['setup', 'groups', 'knockout', 'live', 'archive'].forEach(id => {
                const sec = document.getElementById(`sec-${id}`);
                const tab = document.getElementById(`tab-${id}`);
                if (!sec || !tab) return;
                if (id === tabId) {
                    sec.classList.remove('hidden');
                    tab.classList.remove('text-gray-400');
                    tab.classList.add('text-white', 'bg-tekken-red');
                } else {
                    sec.classList.add('hidden');
                    tab.classList.remove('text-white', 'bg-tekken-red');
                    tab.classList.add('text-gray-400');
                }
            });

            if (tabId === 'live') {
                updateLivePresentationView();
            }
            if (tabId === 'knockout') {
                scheduleBracketConnectorDraw(document.getElementById('bracketTree'));
            }

            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

                function setGroupCapacity(val) {
            if (!requireAdminAction("zmieniać pojemność grup")) return;
            const cap = Math.max(2, parseInt(val) || 4);
            tournament.groupCapacity = cap;
            saveAndSync();
            renderSetup();
        }

                function setCustomGroupCount(val) {
            if (!requireAdminAction("zmieniać liczbę grup")) return;
            tournament.customGroupCount = parseInt(val) || 0;
            saveAndSync();
            renderSetup();
        }

                function setEnableThirdPlace(enabled) {
            if (!requireAdminAction("zmieniać zasady awansu z trzecich miejsc")) return;
            tournament.enableThirdPlaceTable = !!enabled;
            const btnOn = document.getElementById('btn-3rd-on');
            const btnOff = document.getElementById('btn-3rd-off');
            if (btnOn && btnOff) {
                if (enabled) {
                    btnOn.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-black bg-tekken-gold w-1/2 shadow-neon-gold";
                    btnOff.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                } else {
                    btnOff.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red w-1/2";
                    btnOn.className = "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                }
            }
            saveAndSync();
            renderSetup();
        }

                function approvePlayer(idx) {
            if (!requireAdminAction("zatwierdzać zgłoszenia graczy")) return;
            const p = tournament.players[idx];
            if (!p) return;
            p.status = 'approved';

            const rankInput = document.getElementById(`pendingRank_${idx}`);
            const groupSelect = document.getElementById(`pendingGroup_${idx}`);
            if (rankInput) p.rank = parseInt(rankInput.value) || 0;
            if (groupSelect) p.manualGroup = groupSelect.value;

            saveAndSync();
            renderSetup();
            showToast(`Zatwierdzono gracza: ${p.name}`, "success");
        }

                function approveAllPendingPlayers() {
            if (!requireAdminAction("zatwierdzać zgłoszenia graczy")) return;
            let count = 0;
            tournament.players.forEach(p => {
                if (p.status === 'pending') {
                    p.status = 'approved';
                    count++;
                }
            });
            if (count > 0) {
                saveAndSync();
                renderSetup();
                showToast(`Zatwierdzono ${count} nowych graczy!`, "success");
            } else {
                showToast("Brak graczy do zatwierdzenia", "info");
            }
        }

                function updatePlayerRank(idx, newRank) {
            if (!requireAdminAction("zmieniać rangi graczy")) return;
            const approved = tournament.players.filter(p => p.status !== 'pending');
            if (approved[idx]) {
                approved[idx].rank = parseInt(newRank) || 0;
                saveAndSync();
            }
        }

        function getUsedCharactersForPlayer(playerName, excludedSeriesMatch = null) {
            let used = [];
            if (!tournament.enforceUniqueChars) return used;
            if (!playerName || playerName === "BYE" || playerName.includes("Wygrany") || playerName.includes("Przegrany")) return used;

            if (tournament.groups) {
                tournament.groups.forEach(g => {
                    g.matches.forEach(m => {
                        if (m.played) {
                            if (m.p1 === playerName && m.p1Char) used.push(m.p1Char);
                            if (m.p2 === playerName && m.p2Char) used.push(m.p2Char);
                        }
                    });
                });
            }

            if (tournament.playoffs) {
                tournament.playoffs.forEach(m => {
                    if (m.played) {
                        if (m.p1 === playerName && m.p1Char) used.push(m.p1Char);
                        if (m.p2 === playerName && m.p2Char) used.push(m.p2Char);
                    }
                });
            }

            if (tournament.knockout && tournament.knockout.rounds) {
                tournament.knockout.rounds.forEach(r => {
                    r.matches.forEach(m => {
                        if (m === excludedSeriesMatch) return;
                        if (m.games && m.games.length > 0) {
                            m.games.forEach(g => {
                                if (g.played) {
                                    if (m.p1 === playerName && g.p1Char) used.push(g.p1Char);
                                    if (m.p2 === playerName && g.p2Char) used.push(g.p2Char);
                                }
                            });
                        } else if (m.played) {
                            if (m.p1 === playerName && m.p1Char) used.push(m.p1Char);
                            if (m.p2 === playerName && m.p2Char) used.push(m.p2Char);
                        }
                    });
                });

                // Mecz o 3. miejsce również zużywa postać już od pierwszego rozegranego pojedynku serii.
                const thirdMatch = tournament.knockout.thirdPlaceMatch;
                if (thirdMatch && thirdMatch !== excludedSeriesMatch) {
                    if (Array.isArray(thirdMatch.games) && thirdMatch.games.length > 0) {
                        thirdMatch.games.forEach(game => {
                            if (!game.played) return;
                            if (thirdMatch.p1 === playerName && game.p1Char) used.push(game.p1Char);
                            if (thirdMatch.p2 === playerName && game.p2Char) used.push(game.p2Char);
                        });
                    } else if (thirdMatch.played) {
                        if (thirdMatch.p1 === playerName && thirdMatch.p1Char) used.push(thirdMatch.p1Char);
                        if (thirdMatch.p2 === playerName && thirdMatch.p2Char) used.push(thirdMatch.p2Char);
                    }
                }
            }

            return [...new Set(used)];
        }

        function populateCharacterSelect(selectId, playerName, selectedChar = "") {
            const select = document.getElementById(selectId);
            if (!select) return;

            const fullChars = getFullCharacterList();
            const usedChars = getUsedCharactersForPlayer(playerName);
            let html = '<option value="">-- Wybierz Postać --</option>';

            fullChars.forEach(char => {
                const isUsed = tournament.enforceUniqueChars && usedChars.includes(char) && char !== selectedChar;
                html += `<option value="${char}" ${char === selectedChar ? 'selected' : ''} ${isUsed ? 'disabled' : ''}>${char}${isUsed ? ' (Użyta!)' : ''}</option>`;
            });

            select.innerHTML = html;
        }

        function populateSeriesCharacterSelect(selectId, playerName, selectedChar = "", seriesMatch = null) {
            const select = document.getElementById(selectId);
            if (!select) return;
            const fullChars = getFullCharacterList();
            const usedChars = getUsedCharactersForPlayer(playerName, seriesMatch);
            let html = '<option value="">-- Wybór opcjonalny --</option>';
            fullChars.forEach(char => {
                const isUsed = tournament.enforceUniqueChars && usedChars.includes(char) && char !== selectedChar;
                const safeChar = escapeHTML(char);
                html += `<option value="${safeChar}" ${char === selectedChar ? 'selected' : ''} ${isUsed ? 'disabled' : ''}>${safeChar}${isUsed ? ' (Użyta poza tą serią)' : ''}</option>`;
            });
            select.innerHTML = html;
        }

                function addPlayerManually(e) {
            if (!requireAdminAction("dodawać graczy ręcznie")) return;
            e.preventDefault();
            const input = document.getElementById('playerNameInput');
            const rankInput = document.getElementById('playerRankInput');
            const name = input.value.trim();
            const rank = parseInt(rankInput.value) || 0;
            if (!name) return;

            if (name.length > 15) {
                showToast("Nick gracza nie może przekraczać 15 znaków!", "error");
                return;
            }

            if (tournament.players.some(p => p.login === name || p.name === name)) {
                showToast("Gracz o takim Nicku/Loginie już istnieje!", "error");
                return;
            }

            tournament.players.push({
                id: 'p_' + Date.now(),
                login: name,
                password: '123',
                name: name,
                rank: rank,
                status: 'approved',
                manualGroup: 'A',
                votedSurvey: false
            });

            input.value = '';
            rankInput.value = '0';
            saveAndSync();
            renderSetup();
            showToast(`Dodano gracza: ${name} (Login/Nick: ${name}, Hasło: 123)`, 'success');
        }

                function generateQuickPlayers() {
            if (!requireAdminAction("generować graczy testowych")) return;
            const countInput = document.getElementById('quickCount');
            const count = parseInt(countInput.value) || 8;
            const sampleNames = [
                "Kazuya", "Heihachi", "Jin", "King", "Paul", "Law", "Steve", "Hwoarang",
                "Yoshimitsu", "Bryan", "Nina", "Eddy", "Xiaoyu", "Marduk", "Armor King", "Jack-7"
            ];

            if (!tournament.players) tournament.players = [];
            const existingCount = tournament.players.length;
            const approvedCount = tournament.players.filter(p => p.status === 'approved').length + count;
            const groupCount = getEffectiveGroupCount(approvedCount);
            const letters = getGroupLetters(groupCount);

            for (let i = 0; i < count; i++) {
                const idx = existingCount + i;
                const baseName = sampleNames[idx % sampleNames.length];
                let finalName = idx >= sampleNames.length ? `${baseName}_${Math.floor(idx / sampleNames.length) + 1}` : baseName;
                
                let suffix = 1;
                while (tournament.players.some(p => p.name === finalName)) {
                    finalName = `${baseName}_${suffix++}`;
                }

                if (finalName.length > 15) finalName = finalName.substring(0, 15);

                const rank = i % 3 === 2 ? 0 : (i + 1) * 5;
                const manualGroup = letters[Math.floor((existingCount + i) / (tournament.groupCapacity || 4))] || 'A';
                
                tournament.players.push({
                    id: 'p_' + (Date.now() + i + Math.floor(Math.random() * 1000)),
                    login: finalName,
                    password: '123',
                    name: finalName,
                    rank: rank,
                    status: 'approved',
                    manualGroup: manualGroup,
                    votedSurvey: false
                });
            }

            saveAndSync();
            renderSetup();
            showToast(`Dodano ${count} graczy testowych!`, 'success');
        }

                function removePlayer(idx) {
            if (!requireAdminAction("usuwać graczy")) return;
            tournament.players.splice(idx, 1);
            saveAndSync();
            renderSetup();
            showToast("Usunięto gracza", "info");
        }

        function getEffectiveGroupCount(approvedCount) {
            if (tournament.customGroupCount && tournament.customGroupCount > 0) {
                return Math.max(1, Math.min(approvedCount, tournament.customGroupCount));
            }
            const cap = tournament.groupCapacity || 4;
            return Math.max(1, Math.ceil(approvedCount / cap));
        }

        function calculateTargetPowerOf2(numQualifiers) {
            let targetPower = 2;
            while (targetPower < numQualifiers) {
                targetPower *= 2;
            }
            return targetPower;
        }

        function getSeriesWinsRequired(seriesType) {
            const config = tournament.seriesConfig || { semi: 2, final: 3, thirdPlace: 3 };
            const raw = Number(config[seriesType]);
            return Math.max(1, Math.min(10, Number.isFinite(raw) ? Math.floor(raw) : (seriesType === 'semi' ? 2 : 3)));
        }

        function getSeriesMaxGames(seriesType) {
            return getSeriesWinsRequired(seriesType) * 2 - 1;
        }

        function renderSeriesSettings() {
            const config = tournament.seriesConfig || { semi: 2, final: 3, thirdPlace: 3 };
            [['seriesSemiWins', 'semi'], ['seriesFinalWins', 'final'], ['seriesThirdWins', 'thirdPlace']].forEach(([id, key]) => {
                const input = document.getElementById(id);
                if (input && document.activeElement !== input) input.value = getSeriesWinsRequired(key);
            });
        }

                function saveSeriesSettings() {
            if (!requireAdminAction("zmieniać ustawienia serii")) return;
            if (!isAdminLoggedIn) {
                showToast('Zmiana ustawień serii jest dostępna wyłącznie dla organizatora.', 'error');
                renderSeriesSettings();
                return;
            }
            tournament.seriesConfig = {
                semi: Math.max(1, Math.min(10, parseInt(document.getElementById('seriesSemiWins').value) || 2)),
                final: Math.max(1, Math.min(10, parseInt(document.getElementById('seriesFinalWins').value) || 3)),
                thirdPlace: Math.max(1, Math.min(10, parseInt(document.getElementById('seriesThirdWins').value) || 3))
            };
            renderSeriesSettings();
            saveAndSync();
            showToast('Zapisano długość serii w fazie pucharowej.', 'success');
        }

        function renderSetup() {
            const listEl = document.getElementById('playersList');
            const pendingListEl = document.getElementById('pendingPlayersList');
            const pendingCountEl = document.getElementById('pendingCount');
            const countEl = document.getElementById('playersCount');
            const calcEl = document.getElementById('calcGroupsCount');
            const capInput = document.getElementById('groupCapacityInput');
            const groupSelect = document.getElementById('customGroupCountSelect');
            const bracketCapEl = document.getElementById('calcBracketCapacity');
            const thirdAdvEl = document.getElementById('calcThirdPlaceAdvCount');

            if (!listEl || !countEl || !calcEl || !pendingListEl) return;
            renderCustomCharacters();
            renderBranding();
            renderOrganizerMessages();
            renderSeriesSettings();
            const bracketOn = document.getElementById('btn-player-bracket-on');
            const bracketOff = document.getElementById('btn-player-bracket-off');
            if (bracketOn && bracketOff) {
                bracketOn.className = tournament.playerBracketVisible !== false
                    ? "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-black bg-tekken-cyan w-1/2"
                    : "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
                bracketOff.className = tournament.playerBracketVisible === false
                    ? "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-white bg-tekken-red w-1/2"
                    : "px-3 py-1.5 rounded text-xs font-rajdhani font-bold uppercase transition text-gray-400 hover:text-white w-1/2";
            }

            if (capInput && document.activeElement !== capInput) capInput.value = tournament.groupCapacity || 4;
            if (groupSelect) groupSelect.value = tournament.customGroupCount || 0;

            const pendingPlayers = tournament.players.filter(p => p.status === 'pending');
            const approvedPlayers = tournament.players.filter(p => p.status === 'approved');

            pendingCountEl.textContent = pendingPlayers.length;
            countEl.textContent = approvedPlayers.length;
            
            const gCount = getEffectiveGroupCount(approvedPlayers.length);
            calcEl.textContent = gCount;

            const autoTopQualifiers = gCount * 2;
            const targetPower = calculateTargetPowerOf2(autoTopQualifiers);

            if (bracketCapEl) bracketCapEl.textContent = `${targetPower} graczy (Potęga 2)`;
            
            const needed3rd = Math.max(0, targetPower - autoTopQualifiers);
            if (thirdAdvEl) {
                thirdAdvEl.textContent = tournament.enableThirdPlaceTable ? `${needed3rd} osób z 3. miejsc` : 'Wyłączony';
            }

            if (pendingPlayers.length === 0) {
                pendingListEl.innerHTML = `<div class="col-span-full text-center py-4 text-gray-500 font-rajdhani">Brak nowych zgłoszeń graczy.</div>`;
            } else {
                pendingListEl.innerHTML = pendingPlayers.map((p, idx) => `
                    <div class="bg-tekken-card border border-tekken-gold/40 p-3 rounded-lg flex flex-col justify-between space-y-2">
                        <div class="flex justify-between items-start">
                            <div>
                                <span class="font-bold text-white font-rajdhani block truncate max-w-[150px]">${p.name}</span>
                                <span class="text-[10px] text-gray-400 truncate block max-w-[150px]">Login: ${p.login}</span>
                            </div>
                            ${p.firstTime ? '<span class="text-[9px] bg-tekken-cyan/20 text-tekken-cyan font-bold px-1.5 py-0.5 rounded border border-tekken-cyan/40">DEBIUTANT</span>' : ''}
                        </div>
                        <div class="flex items-center gap-2 text-xs">
                            <label class="text-gray-400 font-bold">Ranga:</label>
                            <input type="number" id="pendingRank_${idx}" value="${p.rank}" min="0" class="w-14 bg-tekken-bg border border-tekken-cardBorder rounded px-1 py-0.5 text-center text-tekken-gold font-bold">
                            <label class="text-gray-400 font-bold">Grupa:</label>
                            <select id="pendingGroup_${idx}" class="bg-tekken-bg border border-tekken-cardBorder rounded px-1 py-0.5 text-white font-bold">
                                ${getGroupLetters(gCount).map(l => `<option value="${l}">${l}</option>`).join('')}
                            </select>
                        </div>
                        <div class="flex gap-2 pt-1">
                            <button type="button" onclick="approvePlayer(${tournament.players.indexOf(p)})" class="w-full py-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase rounded transition">
                                Zatwierdź
                            </button>
                        </div>
                    </div>
                `).join('');
            }

            if (approvedPlayers.length === 0) {
                listEl.innerHTML = `<div class="col-span-full text-center py-8 text-gray-500 font-rajdhani">Brak zatwierdzonych uczestników.</div>`;
                return;
            }

            listEl.innerHTML = approvedPlayers.map((p, idx) => `
                <div class="flex flex-wrap items-center justify-between bg-tekken-card border border-tekken-cardBorder p-3 rounded-lg shadow space-x-2">
                    <div class="flex items-center space-x-2 overflow-hidden flex-grow">
                        <span class="font-teko text-xl text-tekken-red w-5">${idx + 1}.</span>
                        <div class="truncate flex-grow">
                            <span class="font-rajdhani font-bold text-white block truncate">${p.name}</span>
                            <div class="flex items-center gap-1 mt-0.5">
                                <span class="text-[10px] text-gray-400">#</span>
                                <input type="number" min="0" value="${p.rank}" onchange="updatePlayerRank(${idx}, this.value)" class="w-12 bg-tekken-bg text-tekken-gold font-bold text-xs px-1 rounded border border-tekken-cardBorder">
                            </div>
                        </div>
                    </div>
                    <details class="mt-2 w-full bg-tekken-bg border border-tekken-cardBorder rounded-lg p-2">
                        <summary class="cursor-pointer text-[9px] font-bold uppercase ${p.paymentStatus === 'paid' ? 'text-emerald-300' : 'text-amber-300'}">Płatność: ${p.paymentStatus === 'paid' ? 'potwierdzona' : 'niepotwierdzona'} • edytuj</summary>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                            <label class="text-[9px] text-gray-400 font-bold uppercase">Status<select id="playerPaymentStatus_${p.id}" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-white"><option value="unpaid" ${p.paymentStatus !== 'paid' ? 'selected' : ''}>Nieopłacone</option><option value="paid" ${p.paymentStatus === 'paid' ? 'selected' : ''}>Opłacone</option></select></label>
                            <label class="text-[9px] text-gray-400 font-bold uppercase">Notatka widoczna dla gracza<input id="playerPaymentNote_${p.id}" maxlength="180" value="${escapeHTML(p.paymentNote || '')}" placeholder="Np. gotówka przy wejściu" class="mt-1 w-full bg-tekken-card border border-tekken-cardBorder rounded px-2 py-1.5 text-xs text-white"></label>
                        </div>
                        <button type="button" onclick="TekkenPlatform.Profiles.updatePlayerPayment('${p.id}')" class="mt-2 px-3 py-1.5 bg-gray-800 border border-tekken-cyan/40 rounded text-[9px] font-bold uppercase text-tekken-cyan">Zapisz informacje o płatności</button>
                    </details>
                    <div class="flex items-center gap-1">
                        <button type="button" onclick="resetPlayerPassword('${p.id}')" title="Resetuj hasło do '123'" class="text-gray-400 hover:text-tekken-gold p-1 transition">
                            <i data-lucide="key" class="w-4 h-4"></i>
                        </button>
                        <button type="button" onclick="removePlayer(${tournament.players.indexOf(p)})" title="Usuń gracza" class="text-gray-500 hover:text-red-400 p-1 transition">
                            <i data-lucide="trash-2" class="w-4 h-4"></i>
                        </button>
                    </div>
                </div>
            `).join('');
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

        function generateBergerGroupMatches(players) {
            let n = players.length;
            let list = [...players];
            let isOdd = (n % 2 !== 0);

            if (isOdd) {
                list.push({ name: "BYE", isDummy: true });
                n++;
            }

            let numRounds = n - 1;
            let half = n / 2;
            let matchesByRound = [];

            for (let r = 0; r < numRounds; r++) {
                let roundMatches = [];
                let pausePlayer = null;

                for (let i = 0; i < half; i++) {
                    let p1 = list[i];
                    let p2 = list[n - 1 - i];

                    if (p1.isDummy) {
                        pausePlayer = p2.name;
                    } else if (p2.isDummy) {
                        pausePlayer = p1.name;
                    } else {
                        roundMatches.push({
                            p1: p1.name, p2: p2.name,
                            p1Score: null, p2Score: null, p1Char: "", p2Char: "", played: false,
                            status: 'red', submissions: {}
                        });
                    }
                }

                matchesByRound.push({ roundNum: r + 1, matches: roundMatches, pausePlayer: pausePlayer });
                list.splice(1, 0, list.pop());
            }

            return matchesByRound;
        }

                function confirmAndGenerateGroups() {
            if (!requireAdminAction("generować grupy")) return;
            const approvedPlayers = tournament.players.filter(p => p.status === 'approved');
            if (approvedPlayers.length < 2) {
                showToast("Zatwierdź co najmniej 2 graczy!", "error");
                return;
            }

            const groupCount = getEffectiveGroupCount(approvedPlayers.length);
            const letters = getGroupLetters(groupCount);
            let groups = letters.map(l => ({ name: `Grupa ${l}`, letter: l, players: [], matches: [], rounds: [] }));

            let rankedPlayers = approvedPlayers.filter(p => p.rank > 0).sort((a, b) => a.rank - b.rank);
            let debutants = approvedPlayers.filter(p => p.rank === 0);

            for (let i = debutants.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [debutants[i], debutants[j]] = [debutants[j], debutants[i]];
            }

            let allOrdered = [...rankedPlayers, ...debutants];
            let pots = [];
            for (let i = 0; i < allOrdered.length; i += groupCount) {
                pots.push(allOrdered.slice(i, i + groupCount));
            }

            pots.forEach(pot => {
                for (let i = pot.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [pot[i], pot[j]] = [pot[j], pot[i]];
                }
                pot.forEach((p, pIdx) => {
                    const targetGroupIdx = pIdx % groupCount;
                    groups[targetGroupIdx].players.push({
                        name: p.name, rank: p.rank,
                        points: 0, wins: 0, losses: 0, roundsWon: 0, roundsLost: 0, diff: 0
                    });
                });
            });

            groups.forEach(g => {
                g.rounds = generateBergerGroupMatches(g.players);
                g.matches = [];
            });

            let globalMatchNum = 1;
            let maxRounds = 0;
            groups.forEach(g => { if (g.rounds.length > maxRounds) maxRounds = g.rounds.length; });

            for (let r = 0; r < maxRounds; r++) {
                groups.forEach(g => {
                    if (g.rounds[r]) {
                        g.rounds[r].matches.forEach(m => {
                            m.globalNum = globalMatchNum++;
                            g.matches.push(m);
                        });
                    }
                });
            }

            tournament.groups = groups;
            tournament.playoffs = [];
            tournament.status = 'groups';
            saveAndSync();
            switchTab('groups');
            renderGroups();
            showToast("Wygenerowano grupy! Zapisy mogą pozostać otwarte zgodnie z ustawieniem organizatora.", "success");
        }

        function sortPlayersInGroup(a, b, g) {
            if (b.points !== a.points) return b.points - a.points;

            if (tournament.tiebreaker === 'diff') {
                if (b.diff !== a.diff) return b.diff - a.diff;
                const h2h = g.matches.find(m => (m.p1 === a.name && m.p2 === b.name) || (m.p1 === b.name && m.p2 === a.name));
                if (h2h && h2h.played) {
                    if (h2h.p1 === a.name) return h2h.p1Score > h2h.p2Score ? -1 : 1;
                    else return h2h.p2Score > h2h.p1Score ? -1 : 1;
                }
                return b.roundsWon - a.roundsWon;
            } else {
                const h2h = g.matches.find(m => (m.p1 === a.name && m.p2 === b.name) || (m.p1 === b.name && m.p2 === a.name));
                if (h2h && h2h.played) {
                    if (h2h.p1 === a.name) return h2h.p1Score > h2h.p2Score ? -1 : 1;
                    else return h2h.p2Score > h2h.p1Score ? -1 : 1;
                }
                return b.diff - a.diff;
            }
        }

        function updateGroupStandings() {
            if (!tournament.groups) return;
            tournament.groups.forEach(g => {
                g.players.forEach(p => {
                    p.points = 0; p.wins = 0; p.losses = 0;
                    p.roundsWon = 0; p.roundsLost = 0; p.diff = 0;
                });

                g.matches.forEach(m => {
                    if (!m.played) return;
                    const p1Obj = g.players.find(p => p.name === m.p1);
                    const p2Obj = g.players.find(p => p.name === m.p2);
                    if (!p1Obj || !p2Obj) return;

                    p1Obj.roundsWon += m.p1Score;
                    p1Obj.roundsLost += m.p2Score;
                    p2Obj.roundsWon += m.p2Score;
                    p2Obj.roundsLost += m.p1Score;

                    if (m.p1Score > m.p2Score) {
                        p1Obj.wins++; p1Obj.points += 3;
                        p2Obj.losses++;
                    } else if (m.p2Score > m.p1Score) {
                        p2Obj.wins++; p2Obj.points += 3;
                        p1Obj.losses++;
                    }
                });

                g.players.forEach(p => { p.diff = p.roundsWon - p.roundsLost; });
            });
        }

                function simulateGroupScores() {
            if (!requireAdminAction("symulować wyniki grup")) return;
            if (!tournament.groups || tournament.groups.length === 0) return;
            const fullChars = getFullCharacterList();

            tournament.groups.forEach(g => {
                g.matches.forEach(m => {
                    if (!m.played) {
                        const winP1 = Math.random() > 0.5;
                        m.p1Score = winP1 ? 4 : Math.floor(Math.random() * 4);
                        m.p2Score = winP1 ? Math.floor(Math.random() * 4) : 4;
                        
                        const p1Used = getUsedCharactersForPlayer(m.p1);
                        const p2Used = getUsedCharactersForPlayer(m.p2);
                        const p1Avail = fullChars.filter(c => !p1Used.includes(c));
                        const p2Avail = fullChars.filter(c => !p2Used.includes(c));

                        m.p1Char = p1Avail[Math.floor(Math.random() * p1Avail.length)] || "Kazuya";
                        m.p2Char = p2Avail[Math.floor(Math.random() * p2Avail.length)] || "Paul";
                        m.played = true;
                        m.status = 'green';

                        g.rounds.forEach(r => {
                            r.matches.forEach(rm => {
                                if (rm.globalNum === m.globalNum) {
                                    Object.assign(rm, m);
                                }
                            });
                        });
                    }
                });
            });
            updateGroupStandings();
            saveAndSync();
            renderGroups();
            showToast("Wyniki grup zautomatyzowane!", "success");
        }

        function getThirdPlaceStandings() {
            if (!tournament.groups || tournament.groups.length === 0) return [];
            let thirdPlayers = [];
            tournament.groups.forEach(g => {
                let sorted = [...g.players].sort((a, b) => sortPlayersInGroup(a, b, g));
                if (sorted.length >= 3) {
                    thirdPlayers.push({
                        ...sorted[2],
                        groupLetter: g.letter,
                        groupName: g.name
                    });
                }
            });

            thirdPlayers.sort((a, b) => {
                if (b.points !== a.points) return b.points - a.points;
                if (b.diff !== a.diff) return b.diff - a.diff;
                return b.roundsWon - a.roundsWon;
            });

            const gCount = tournament.groups.length;
            const autoQual = gCount * 2;
            const targetPower = calculateTargetPowerOf2(autoQual);
            const needed3rd = Math.max(0, targetPower - autoQual);

            if (needed3rd > 0 && thirdPlayers.length > needed3rd) {
                const lastQual = thirdPlayers[needed3rd - 1];
                const firstNonQual = thirdPlayers[needed3rd];
                const isTied = tournament.tiebreaker === 'diff'
                    ? (lastQual.points === firstNonQual.points && lastQual.diff === firstNonQual.diff && lastQual.roundsWon === firstNonQual.roundsWon)
                    : (lastQual.points === firstNonQual.points);
                
                if (isTied) {
                    thirdPlayers.forEach(p => {
                        const tied = tournament.tiebreaker === 'diff'
                            ? (p.points === lastQual.points && p.diff === lastQual.diff && p.roundsWon === lastQual.roundsWon)
                            : (p.points === lastQual.points);
                        if (tied) p.needsPlayoff = true;
                    });
                }
            }

            return thirdPlayers;
        }

        function getThirdPlacePlayerStatus(playerName, index, neededSpots, standings) {
            // Jeżeli zawodnik ma już konkretny mecz barażowy, jego wynik ma pierwszeństwo
            // przed nierozstrzygniętym nadal remisem widocznym w tabeli zbiorczej.
            const playoffMatch = (tournament.playoffs || []).find(match => match.p1 === playerName || match.p2 === playerName);
            if (playoffMatch) {
                if (!playoffMatch.played) return { label: 'BARAŻ', className: 'bg-rose-950 text-rose-300 border-rose-600' };
                const winner = playoffMatch.p1Score > playoffMatch.p2Score ? playoffMatch.p1 : playoffMatch.p2;
                return winner === playerName
                    ? { label: 'AWANS', className: 'bg-emerald-950 text-emerald-300 border-emerald-600' }
                    : { label: 'POZA AWANSEM', className: 'bg-slate-900 text-slate-400 border-slate-700' };
            }

            if (!areAllGroupMatchesPlayed()) return { label: 'W TRAKCIE', className: 'bg-slate-800 text-slate-300 border-slate-600' };
            if (neededSpots <= 0) return { label: 'NIE DOTYCZY', className: 'bg-slate-800 text-slate-400 border-slate-700' };

            const evalRes = evaluateKnockoutQualifiers();
            if (evalRes && evalRes.needsPlayoffs) {
                if ((evalRes.tiedPlayers || []).some(player => player.name === playerName)) return { label: 'BARAŻ', className: 'bg-rose-950 text-rose-300 border-rose-600' };
                if ((evalRes.clean3rdQualifiers || []).some(player => player.name === playerName)) return { label: 'AWANS', className: 'bg-emerald-950 text-emerald-300 border-emerald-600' };
                return { label: 'POZA AWANSEM', className: 'bg-slate-900 text-slate-400 border-slate-700' };
            }
            return index < neededSpots
                ? { label: 'AWANS', className: 'bg-emerald-950 text-emerald-300 border-emerald-600' }
                : { label: 'POZA AWANSEM', className: 'bg-slate-900 text-slate-400 border-slate-700' };
        }

        function renderGroups() {
            const container = document.getElementById('groupsContainer');
            const thirdTableContainer = document.getElementById('thirdPlaceTableContainer');
            const thirdTableBody = document.getElementById('thirdPlaceTableBody');
            const thirdBadge = document.getElementById('thirdPlaceStatusBadge');
            const playoffsContainer = document.getElementById('playoffsContainer');
            const playoffsList = document.getElementById('playoffMatchesList');

            if (!container) return;

            if (!tournament.groups || tournament.groups.length === 0) {
                container.innerHTML = `<div class="col-span-full text-center py-12 text-gray-500 font-rajdhani">Brak aktywnych grup. Najpierw zatwierdź grupy.</div>`;
                if (thirdTableContainer) thirdTableContainer.classList.add('hidden');
                if (playoffsContainer) playoffsContainer.classList.add('hidden');
                return;
            }

            if (tournament.playoffs && tournament.playoffs.length > 0 && playoffsContainer && playoffsList) {
                playoffsContainer.classList.remove('hidden');
                playoffsList.innerHTML = tournament.playoffs.map((m, poIdx) => {
                    const ledClass = m.status === 'green' ? 'led-green' : m.status === 'orange' ? 'led-orange' : 'led-red';
                    return `
                        <div onclick="openMatchModal('playoff', ${poIdx}, 0)" class="bg-tekken-bg border border-tekken-cardBorder hover:border-tekken-red rounded-xl p-4 cursor-pointer transition shadow flex justify-between items-center">
                            <div class="space-y-1">
                                <div class="flex items-center gap-2">
                                    <span class="led-indicator ${ledClass}"></span>
                                    <span class="text-xs font-teko text-tekken-gold uppercase">Mecz Barażowy #${m.globalNum}</span>
                                </div>
                                <div class="font-bold text-white text-base">
                                    <span class="text-tekken-red">${m.p1}</span> vs <span class="text-tekken-cyan">${m.p2}</span>
                                </div>
                            </div>
                            <div class="font-teko text-2xl font-bold px-3 py-1 bg-tekken-card rounded border border-tekken-cardBorder text-white">
                                ${m.played ? `${m.p1Score} : ${m.p2Score}` : 'WPISZ WYNIK'}
                            </div>
                        </div>
                    `;
                }).join('');
            } else if (playoffsContainer) {
                playoffsContainer.classList.add('hidden');
            }

            if (tournament.enableThirdPlaceTable && thirdTableContainer && thirdTableBody) {
                const thirdStandings = getThirdPlaceStandings();
                if (thirdStandings.length > 0) {
                    thirdTableContainer.classList.remove('hidden');
                    const gCount = tournament.groups.length;
                    const autoQual = gCount * 2;
                    const targetPower = calculateTargetPowerOf2(autoQual);
                    const needed3rd = Math.max(0, targetPower - autoQual);

                    if (thirdBadge) thirdBadge.textContent = `Awansują najlepsze ${needed3rd} osoby (Łączna drabinka: ${targetPower})`;

                    thirdTableBody.innerHTML = `
                        <table class="w-full text-left text-xs font-rajdhani">
                            <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                <tr>
                                    <th class="py-2 px-2">Miejsce</th>
                                    <th class="py-2 px-2">Gracz</th>
                                    <th class="py-2 px-2">Grupa</th>
                                    <th class="py-2 px-2 text-center">Ranga</th>
                                    <th class="py-2 px-2 text-center">M</th>
                                    <th class="py-2 px-2 text-center">Z</th>
                                    <th class="py-2 px-2 text-center">P</th>
                                    <th class="py-2 px-2 text-center">R+</th>
                                    <th class="py-2 px-2 text-center">R-</th>
                                    <th class="py-2 px-2 text-center">(+/-)</th>
                                    <th class="py-2 px-2 text-center text-tekken-gold">Pkt</th>
                                    <th class="py-2 px-2 text-center">Status</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-tekken-cardBorder font-semibold">
                                ${thirdStandings.map((p, idx) => {
                                    const status = getThirdPlacePlayerStatus(p.name, idx, needed3rd, thirdStandings);
                                    const isQual = status.label === 'AWANS';
                                    const isTie = status.label === 'BARAŻ';
                                    return `
                                        <tr class="${isTie ? 'bg-rose-950/20' : isQual ? 'bg-emerald-950/20' : ''}">
                                            <td class="py-2 px-2 font-teko text-lg text-tekken-gold">${idx + 1}</td>
                                            <td class="py-2 px-2 text-white font-bold">${p.name}</td>
                                            <td class="py-2 px-2 text-tekken-cyan font-bold">${p.groupName}</td>
                                            <td class="py-2 px-2 text-center">${getPlayerRankBadgeHTML(p.rank)}</td>
                                            <td class="py-2 px-2 text-center">${p.wins + p.losses}</td>
                                            <td class="py-2 px-2 text-center text-emerald-400">${p.wins}</td>
                                            <td class="py-2 px-2 text-center text-rose-400">${p.losses}</td>
                                            <td class="py-2 px-2 text-center">${p.roundsWon}</td>
                                            <td class="py-2 px-2 text-center">${p.roundsLost}</td>
                                            <td class="py-2 px-2 text-center ${p.diff > 0 ? 'text-emerald-400' : p.diff < 0 ? 'text-rose-400' : ''}">${p.diff > 0 ? '+' + p.diff : p.diff}</td>
                                            <td class="py-2 px-2 text-center text-tekken-gold font-bold text-sm">${p.points}</td>
                                            <td class="py-2 px-2 text-center">
                                                <span class="text-[9px] font-bold px-2 py-0.5 rounded border uppercase ${status.className}">${status.label}</span>
                                            </td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    `;
                } else {
                    thirdTableContainer.classList.add('hidden');
                }
            }

            // SZTYWNE 3 KOLUMNY DLA GRUP I LINIOWE WIDOKI BEZ SCROLLBARÓW
            container.innerHTML = tournament.groups.map((g, gIdx) => {
                let sortedPlayers = [...g.players].sort((a, b) => sortPlayersInGroup(a, b, g));

                return `
                    <div class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-4 shadow-xl space-y-4">
                        <div class="flex justify-between items-center border-b border-tekken-cardBorder pb-2">
                            <h3 class="font-teko text-2xl text-tekken-cyan uppercase tracking-wider">${g.name}</h3>
                            <span class="text-xs text-gray-400 font-rajdhani">${g.players.length} graczy</span>
                        </div>
                        <div class="overflow-x-auto">
                            <table class="w-full text-left text-xs font-rajdhani">
                                <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                    <tr>
                                        <th class="py-1 px-1">#</th>
                                        <th class="py-1 px-1">Gracz</th>
                                        <th class="py-1 px-1 text-center">M</th>
                                        <th class="py-1 px-1 text-center">Z</th>
                                        <th class="py-1 px-1 text-center">P</th>
                                        <th class="py-1 px-1 text-center">R+</th>
                                        <th class="py-1 px-1 text-center">R-</th>
                                        <th class="py-1 px-1 text-center">(+/-)</th>
                                        <th class="py-1 px-1 text-center text-tekken-gold">Pkt</th>
                                    </tr>
                                </thead>
                                <tbody class="divide-y divide-tekken-cardBorder font-semibold">
                                    ${sortedPlayers.map((p, pIdx) => `
                                        <tr class="${pIdx < 2 ? 'bg-tekken-cyan/10' : ''}">
                                            <td class="py-2 px-1 text-tekken-gold font-teko text-base">${pIdx + 1}</td>
                                            <td class="py-2 px-1 text-white flex items-center justify-between">
                                                <div class="flex items-center gap-1 truncate">
                                                    <span class="truncate font-bold">${p.name}</span>
                                                    ${getPlayerRankBadgeHTML(p.rank)}
                                                </div>
                                                ${pIdx < 2 ? '<span class="bg-tekken-cyan text-black text-[8px] font-bold px-1 rounded uppercase ml-1">AWANS</span>' : ''}
                                            </td>
                                            <td class="py-2 px-1 text-center text-gray-300">${p.wins + p.losses}</td>
                                            <td class="py-2 px-1 text-center text-emerald-400 font-bold">${p.wins}</td>
                                            <td class="py-2 px-1 text-center text-rose-400">${p.losses}</td>
                                            <td class="py-2 px-1 text-center text-gray-300">${p.roundsWon}</td>
                                            <td class="py-2 px-1 text-center text-gray-300">${p.roundsLost}</td>
                                            <td class="py-2 px-1 text-center ${p.diff > 0 ? 'text-emerald-400' : p.diff < 0 ? 'text-rose-400' : 'text-gray-300'}">${p.diff > 0 ? '+' + p.diff : p.diff}</td>
                                            <td class="py-2 px-1 text-center text-tekken-gold font-bold text-xs">${p.points}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>

                        <div class="space-y-3 pt-2 border-t border-tekken-cardBorder">
                            <h4 class="font-teko text-lg text-white uppercase tracking-wider">Kolejki i Mecze w Grupie</h4>
                            <div class="space-y-3">
                                ${(g.rounds || []).map((r) => `
                                    <div class="bg-tekken-bg/80 border border-tekken-cardBorder p-2.5 rounded-lg space-y-1.5">
                                        <div class="flex justify-between items-center text-xs font-rajdhani font-bold border-b border-tekken-cardBorder/60 pb-1">
                                            <span class="text-tekken-gold uppercase">KOLEJKA ${r.roundNum}</span>
                                            ${r.pausePlayer ? `<span class="text-[10px] text-gray-400 uppercase">Pauzuje: <span class="text-tekken-cyan font-bold">${r.pausePlayer}</span></span>` : ''}
                                        </div>
                                        <div class="space-y-1">
                                            ${r.matches.map((m) => {
                                                const mIdx = g.matches.findIndex(matchItem => matchItem.globalNum === m.globalNum);
                                                const ledClass = m.status === 'green' ? 'led-green' : m.status === 'orange' ? 'led-orange' : 'led-red';
                                                return `
                                                    <div onclick="openMatchModal('group', ${gIdx}, ${mIdx >= 0 ? mIdx : 0})" class="flex justify-between items-center bg-tekken-card border border-tekken-cardBorder hover:border-tekken-red/60 px-2 py-1.5 rounded cursor-pointer transition-all">
                                                        <div class="flex items-center gap-1 w-5/12 text-right justify-end truncate">
                                                            <span class="text-xs font-rajdhani font-semibold text-gray-300 truncate ${m.played && m.p1Score > m.p2Score ? 'text-tekken-gold font-bold' : ''}">${m.p1}</span>
                                                            ${m.p1Char ? `<span class="text-[9px] text-tekken-cyan font-bold">(${m.p1Char})</span>` : ''}
                                                        </div>
                                                        <div class="flex items-center gap-1">
                                                            <span class="led-indicator ${ledClass}"></span>
                                                            <span class="font-teko text-base px-2 py-0.5 rounded bg-tekken-darkBlue border border-tekken-cardBorder text-white min-w-[45px] text-center">
                                                                ${m.played ? `${m.p1Score} : ${m.p2Score}` : `M#${m.globalNum}`}
                                                            </span>
                                                        </div>
                                                        <div class="flex items-center gap-1 w-5/12 truncate">
                                                            ${m.p2Char ? `<span class="text-[9px] text-tekken-cyan font-bold">(${m.p2Char})</span>` : ''}
                                                            <span class="text-xs font-rajdhani font-semibold text-gray-300 truncate ${m.played && m.p2Score > m.p1Score ? 'text-tekken-gold font-bold' : ''}">${m.p2}</span>
                                                        </div>
                                                    </div>
                                                `;
                                            }).join('')}
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

                function openMatchModal(type, idx1, idx2) {
            if (!requireAdminAction("edytować wyniki meczów")) return;
            currentActiveMatch = { type, idx1, idx2 };
            const modal = document.getElementById('matchModal');
            const title = document.getElementById('modalTitle');
            const formatInfo = document.getElementById('modalFormatInfo');
            const p1Name = document.getElementById('modalP1Name');
            const p2Name = document.getElementById('modalP2Name');
            const p1Score = document.getElementById('modalP1Score');
            const p2Score = document.getElementById('modalP2Score');
            const singleMatchContainer = document.getElementById('singleMatchContainer');
            const seriesMatchesContainer = document.getElementById('seriesMatchesContainer');
            const subBox = document.getElementById('modalSubmissionsStatusBox');
            const p1SubText = document.getElementById('modalP1SubText');
            const p2SubText = document.getElementById('modalP2SubText');

            if (!modal) return;
            let m = null;

            if (type === 'playoff') {
                singleMatchContainer.classList.remove('hidden');
                seriesMatchesContainer.classList.add('hidden');
                subBox.classList.remove('hidden');

                m = tournament.playoffs[idx1];
                title.textContent = `Mecz Barażowy #${m.globalNum}: ${m.p1} vs ${m.p2}`;
                formatInfo.textContent = "BARAŻ O AWANS DO FAZY PUCHAROWEJ: FT4";
                p1Name.textContent = m.p1;
                p2Name.textContent = m.p2;
                p1Score.value = m.p1Score !== null ? m.p1Score : 0;
                p2Score.value = m.p2Score !== null ? m.p2Score : 0;

                populateCharacterSelect('modalP1Char', m.p1, m.p1Char || "");
                populateCharacterSelect('modalP2Char', m.p2, m.p2Char || "");
            } else if (type === 'group') {
                singleMatchContainer.classList.remove('hidden');
                seriesMatchesContainer.classList.add('hidden');
                subBox.classList.remove('hidden');

                const g = tournament.groups[idx1];
                m = g.matches[idx2];
                title.textContent = `Mecz #${m.globalNum} w ${g.name}`;
                formatInfo.textContent = "FAZA GRUPOWA: 1 MECZ DO 4 WYGRANYCH RUND (FT4)";
                p1Name.textContent = m.p1;
                p2Name.textContent = m.p2;
                p1Score.value = m.p1Score !== null ? m.p1Score : 0;
                p2Score.value = m.p2Score !== null ? m.p2Score : 0;

                populateCharacterSelect('modalP1Char', m.p1, m.p1Char || "");
                populateCharacterSelect('modalP2Char', m.p2, m.p2Char || "");
            } else if (type === 'knockout') {
                const r = tournament.knockout.rounds[idx1];
                m = r.matches[idx2];
                title.textContent = `Mecz #${m.globalNum} - ${r.name}`;

                const isSemi = (r.name === 'Półfinał');
                const isFinal = (r.name === 'Finał');

                if (isSemi || isFinal) {
                    singleMatchContainer.classList.add('hidden');
                    seriesMatchesContainer.classList.remove('hidden');
                    subBox.classList.add('hidden');

                    const seriesType = isFinal ? 'final' : 'semi';
                    const requiredWins = getSeriesWinsRequired(seriesType);
                    const maxGames = getSeriesMaxGames(seriesType);
                    formatInfo.textContent = `${r.name.toUpperCase()}: SERIA BO${maxGames} (DO ${requiredWins} WYGRANYCH)`;

                    document.getElementById('seriesP1Name').textContent = getMatchPlayerDisplayName(m.p1, 'knockout', idx1, idx2, 'p1');
                    document.getElementById('seriesP2Name').textContent = getMatchPlayerDisplayName(m.p2, 'knockout', idx1, idx2, 'p2');

                    if (!m.games) m.games = [];
                    while (m.games.length < maxGames) m.games.push({ p1: 0, p2: 0, p1Char: m.p1Char || '', p2Char: m.p2Char || '', played: false });
                    m.p1Char = m.p1Char || m.games.find(game => game.p1Char)?.p1Char || '';
                    m.p2Char = m.p2Char || m.games.find(game => game.p2Char)?.p2Char || '';
                    populateSeriesCharacterSelect('seriesP1CharacterSelect', m.p1, m.p1Char || '', m);
                    populateSeriesCharacterSelect('seriesP2CharacterSelect', m.p2, m.p2Char || '', m);
                    ['seriesP1CharacterSelect', 'seriesP2CharacterSelect'].forEach(id => {
                        const selector = document.getElementById(id);
                        if (selector) {
                            selector.disabled = false;
                            selector.title = 'Opcjonalna postać domyślna. Możesz zmienić postać osobno w każdym pojedynku.';
                        }
                    });
                    renderSeriesGamesInputs(m.games, maxGames, m.p1, m.p2);
                    updateSeriesHeaderScore();
                } else {
                    singleMatchContainer.classList.remove('hidden');
                    seriesMatchesContainer.classList.add('hidden');
                    subBox.classList.remove('hidden');

                    formatInfo.textContent = `${r.name.toUpperCase()}: 1 MECZ DO 4 WYGRANYCH (FT4)`;
                    p1Name.textContent = getMatchPlayerDisplayName(m.p1, 'knockout', idx1, idx2, 'p1');
                    p2Name.textContent = getMatchPlayerDisplayName(m.p2, 'knockout', idx1, idx2, 'p2');
                    p1Score.value = m.p1Score !== null ? m.p1Score : 0;
                    p2Score.value = m.p2Score !== null ? m.p2Score : 0;

                    populateCharacterSelect('modalP1Char', m.p1, m.p1Char || "");
                    populateCharacterSelect('modalP2Char', m.p2, m.p2Char || "");
                }
            } else if (type === 'thirdPlace') {
                m = tournament.knockout.thirdPlaceMatch;
                title.textContent = `Mecz #${m.globalNum} - O 3. Miejsce`;
                const requiredWins = getSeriesWinsRequired('thirdPlace');
                const maxGames = getSeriesMaxGames('thirdPlace');
                formatInfo.textContent = `MECZ O 3. MIEJSCE: SERIA BO${maxGames} (DO ${requiredWins} WYGRANYCH)`;
                singleMatchContainer.classList.add('hidden');
                seriesMatchesContainer.classList.remove('hidden');
                subBox.classList.add('hidden');

                document.getElementById('seriesP1Name').textContent = getMatchPlayerDisplayName(m.p1, 'thirdPlace', '3rd', 0, 'p1');
                document.getElementById('seriesP2Name').textContent = getMatchPlayerDisplayName(m.p2, 'thirdPlace', '3rd', 1, 'p2');

                if (!m.games) m.games = [];
                while (m.games.length < maxGames) m.games.push({ p1: 0, p2: 0, p1Char: m.p1Char || '', p2Char: m.p2Char || '', played: false });
                m.p1Char = m.p1Char || m.games.find(game => game.p1Char)?.p1Char || '';
                m.p2Char = m.p2Char || m.games.find(game => game.p2Char)?.p2Char || '';
                populateSeriesCharacterSelect('seriesP1CharacterSelect', m.p1, m.p1Char || '', m);
                populateSeriesCharacterSelect('seriesP2CharacterSelect', m.p2, m.p2Char || '', m);
                ['seriesP1CharacterSelect', 'seriesP2CharacterSelect'].forEach(id => {
                    const selector = document.getElementById(id);
                    if (selector) {
                        selector.disabled = false;
                        selector.title = 'Opcjonalna postać domyślna. Możesz zmienić postać osobno w każdym pojedynku.';
                    }
                });
                renderSeriesGamesInputs(m.games, maxGames, m.p1, m.p2);
                updateSeriesHeaderScore();
            }

            if (m && subBox && !subBox.classList.contains('hidden')) {
                const subP1 = m.submissions?.p1;
                const subP2 = m.submissions?.p2;

                p1SubText.textContent = subP1 ? `Gracz ${m.p1}: Wynik ${subP1.scoreP1}:${subP1.scoreP2} (${subP1.char})` : `Gracz ${m.p1}: Brak zgłoszenia`;
                p2SubText.textContent = subP2 ? `Gracz ${m.p2}: Wynik ${subP2.scoreP1}:${subP2.scoreP2} (${subP2.char})` : `Gracz ${m.p2}: Brak zgłoszenia`;
            }

            modal.classList.remove('hidden');
        }

        function hasPlayedSeriesGame(match) {
            return !!(match && Array.isArray(match.games) && match.games.some(game => game.played));
        }

        function renderSeriesGamesInputs(games, maxGames, p1Name, p2Name) {
            const container = document.getElementById('seriesGamesList');
            if (!container) return;
            const match = getCurrentSeriesMatch();
            const visibleGames = games.slice(0, maxGames);
            container.innerHTML = visibleGames.map((game, idx) => `
                <div class="bg-tekken-bg p-3 rounded border border-tekken-cardBorder space-y-3">
                    <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-rajdhani font-bold text-tekken-gold">Pojedynek #${idx + 1}</span>
                        <div class="flex items-center gap-2">
                            <input type="number" min="0" max="4" value="${game.p1}" onchange="updateSeriesGameVal(${idx}, 'p1', this.value)" class="w-12 text-center font-teko text-xl bg-tekken-darkBlue border border-tekken-red rounded text-white focus:outline-none">
                            <span class="text-xs text-gray-500 font-bold">:</span>
                            <input type="number" min="0" max="4" value="${game.p2}" onchange="updateSeriesGameVal(${idx}, 'p2', this.value)" class="w-12 text-center font-teko text-xl bg-tekken-darkBlue border border-tekken-cyan rounded text-white focus:outline-none">
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label class="block text-[10px] text-tekken-red font-bold uppercase">${escapeHTML(p1Name || 'P1')} — postać (opcjonalnie)
                            <select id="seriesGameP1Char_${idx}" onchange="updateSeriesGameChar(${idx}, 'p1Char', this.value)" class="mt-1 w-full bg-tekken-darkBlue border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white"></select>
                        </label>
                        <label class="block text-[10px] text-tekken-cyan font-bold uppercase">${escapeHTML(p2Name || 'P2')} — postać (opcjonalnie)
                            <select id="seriesGameP2Char_${idx}" onchange="updateSeriesGameChar(${idx}, 'p2Char', this.value)" class="mt-1 w-full bg-tekken-darkBlue border border-tekken-cardBorder rounded px-2 py-2 text-xs text-white"></select>
                        </label>
                    </div>
                </div>
            `).join('');

            visibleGames.forEach((game, idx) => {
                const p1Selected = game.p1Char !== undefined ? (game.p1Char || '') : (match?.p1Char || '');
                const p2Selected = game.p2Char !== undefined ? (game.p2Char || '') : (match?.p2Char || '');
                populateSeriesCharacterSelect(`seriesGameP1Char_${idx}`, p1Name, p1Selected, match);
                populateSeriesCharacterSelect(`seriesGameP2Char_${idx}`, p2Name, p2Selected, match);
            });
        }

        function getCurrentSeriesMatch() {
            if (!currentActiveMatch) return null;
            const { type, idx1, idx2 } = currentActiveMatch;
            if (type === 'knockout') return tournament.knockout?.rounds?.[idx1]?.matches?.[idx2] || null;
            if (type === 'thirdPlace') return tournament.knockout?.thirdPlaceMatch || null;
            return null;
        }

        function updateSeriesSharedCharacter(side, value) {
            const match = getCurrentSeriesMatch();
            if (!match) return;
            const key = side === 'p1' ? 'p1Char' : 'p2Char';
            match[key] = value || '';
            match.games = match.games || [];
            match.games.forEach(game => { game[key] = value || ''; });
            const maxGames = currentActiveMatch.type === 'thirdPlace'
                ? getSeriesMaxGames('thirdPlace')
                : getSeriesMaxGames(tournament.knockout.rounds[currentActiveMatch.idx1].name === 'Finał' ? 'final' : 'semi');
            renderSeriesGamesInputs(match.games, maxGames, match.p1, match.p2);
        }

        function updateSeriesGameVal(gameIdx, playerKey, val) {
            let intVal = parseInt(val) || 0;
            if (intVal > 4) intVal = 4;
            if (intVal < 0) intVal = 0;

            const { type, idx1, idx2 } = currentActiveMatch;
            let match = null;
            if (type === 'knockout') match = tournament.knockout.rounds[idx1].matches[idx2];
            else if (type === 'thirdPlace') match = tournament.knockout.thirdPlaceMatch;

            if (match && match.games && match.games[gameIdx]) {
                match.games[gameIdx][playerKey] = intVal;
                match.games[gameIdx].played = (match.games[gameIdx].p1 > 0 || match.games[gameIdx].p2 > 0);
            }
            updateSeriesHeaderScore();
        }

        function updateSeriesGameChar(gameIdx, charKey, val) {
            const match = getCurrentSeriesMatch();
            if (!match || !match.games || !match.games[gameIdx]) return;
            match.games[gameIdx][charKey] = val || '';
        }

        function updateSeriesHeaderScore() {
            const match = getCurrentSeriesMatch();
            if (!match || !match.games) return;
            let p1Wins = 0, p2Wins = 0;
            match.games.forEach(game => {
                if (!game.played) return;
                if (game.p1 > game.p2) p1Wins++;
                else if (game.p2 > game.p1) p2Wins++;
            });
            document.getElementById('seriesScoreP1').textContent = p1Wins;
            document.getElementById('seriesScoreP2').textContent = p2Wins;
        }

        function closeMatchModal() {
            const modal = document.getElementById('matchModal');
            if (modal) modal.classList.add('hidden');
            currentActiveMatch = null;
        }

                function saveMatchScore() {
            if (!requireAdminAction("zapisywać wyniki meczów")) return;
            if (!currentActiveMatch) return;
            const p1ScoreVal = Math.min(4, Math.max(0, parseInt(document.getElementById('modalP1Score').value) || 0));
            const p2ScoreVal = Math.min(4, Math.max(0, parseInt(document.getElementById('modalP2Score').value) || 0));
            const p1CharVal = document.getElementById('modalP1Char') ? document.getElementById('modalP1Char').value : "";
            const p2CharVal = document.getElementById('modalP2Char') ? document.getElementById('modalP2Char').value : "";

            const { type, idx1, idx2 } = currentActiveMatch;

            if (type === 'playoff') {
                const m = tournament.playoffs[idx1];
                m.p1Score = p1ScoreVal;
                m.p2Score = p2ScoreVal;
                m.p1Char = p1CharVal;
                m.p2Char = p2CharVal;
                m.played = true;
                m.status = 'green';
                renderGroups();
            } else if (type === 'group') {
                const g = tournament.groups[idx1];
                const m = g.matches[idx2];
                m.p1Score = p1ScoreVal;
                m.p2Score = p2ScoreVal;
                m.p1Char = p1CharVal;
                m.p2Char = p2CharVal;
                m.played = true;
                m.status = 'green';

                g.rounds.forEach(r => {
                    r.matches.forEach(rm => {
                        if (rm.globalNum === m.globalNum) {
                            Object.assign(rm, m);
                        }
                    });
                });

                updateGroupStandings();
                renderGroups();
            } else if (type === 'knockout') {
                const r = tournament.knockout.rounds[idx1];
                const m = r.matches[idx2];
                const isSemi = (r.name === 'Półfinał');
                const isFinal = (r.name === 'Finał');

                if (isSemi || isFinal) {
                    const seriesType = isFinal ? 'final' : 'semi';
                    const requiredWins = getSeriesWinsRequired(seriesType);
                    const maxGames = getSeriesMaxGames(seriesType);
                    const seriesGames = (m.games || []).slice(0, maxGames);
                    let p1Wins = 0, p2Wins = 0;
                    seriesGames.forEach(game => {
                        if (game.played && game.p1 > game.p2) p1Wins++;
                        else if (game.played && game.p2 > game.p1) p2Wins++;
                    });
                    if (p1Wins >= requiredWins && p2Wins >= requiredWins) {
                        showToast('Seria nie może mieć dwóch zwycięzców. Sprawdź wyniki pojedynków.', 'error');
                        return;
                    }
                    m.p1Char = m.p1Char || seriesGames.find(game => game.p1Char)?.p1Char || '';
                    m.p2Char = m.p2Char || seriesGames.find(game => game.p2Char)?.p2Char || '';
                    m.games = seriesGames.map(game => ({ ...game, p1Char: game.p1Char ?? m.p1Char ?? '', p2Char: game.p2Char ?? m.p2Char ?? '' }));
                    m.p1Series = p1Wins;
                    m.p2Series = p2Wins;
                    m.p1Score = p1Wins;
                    m.p2Score = p2Wins;
                    m.played = p1Wins >= requiredWins || p2Wins >= requiredWins;
                    m.status = m.played ? 'green' : (seriesGames.some(game => game.played) ? 'orange' : 'red');
                } else {
                    m.p1Score = p1ScoreVal;
                    m.p2Score = p2ScoreVal;
                    m.p1Char = p1CharVal;
                    m.p2Char = p2CharVal;
                    m.played = true;
                    m.status = 'green';
                }
                updateKnockoutProgression();
            } else if (type === 'thirdPlace') {
                const m = tournament.knockout.thirdPlaceMatch;
                const requiredWins = getSeriesWinsRequired('thirdPlace');
                const maxGames = getSeriesMaxGames('thirdPlace');
                const seriesGames = (m.games || []).slice(0, maxGames);
                let p1Wins = 0, p2Wins = 0;
                seriesGames.forEach(game => {
                    if (game.played && game.p1 > game.p2) p1Wins++;
                    else if (game.played && game.p2 > game.p1) p2Wins++;
                });
                if (p1Wins >= requiredWins && p2Wins >= requiredWins) {
                    showToast('Seria nie może mieć dwóch zwycięzców. Sprawdź wyniki pojedynków.', 'error');
                    return;
                }
                m.p1Char = m.p1Char || seriesGames.find(game => game.p1Char)?.p1Char || '';
                m.p2Char = m.p2Char || seriesGames.find(game => game.p2Char)?.p2Char || '';
                m.games = seriesGames.map(game => ({ ...game, p1Char: game.p1Char ?? m.p1Char ?? '', p2Char: game.p2Char ?? m.p2Char ?? '' }));
                m.p1Series = p1Wins;
                m.p2Series = p2Wins;
                m.p1Score = p1Wins;
                m.p2Score = p2Wins;
                m.played = p1Wins >= requiredWins || p2Wins >= requiredWins;
                m.status = m.played ? 'green' : (seriesGames.some(game => game.played) ? 'orange' : 'red');
                renderKnockout();
            }

            saveAndSync();
            closeMatchModal();
            showToast("Zatwierdzono i zapisano wynik meczu!", "success");
        }

        function getGroupRankings() {
            let rankings = [];
            if (!tournament.groups) return rankings;
            tournament.groups.forEach(g => {
                let sorted = [...g.players].sort((a, b) => sortPlayersInGroup(a, b, g));
                rankings.push({
                    groupLetter: g.letter,
                    first: sorted[0] ? { name: sorted[0].name, tag: `1${g.letter}` } : null,
                    second: sorted[1] ? { name: sorted[1].name, tag: `2${g.letter}` } : null
                });
            });
            return rankings;
        }

        function findPlayerGroupLetter(playerName) {
            const group = (tournament.groups || []).find(item => (item.players || []).some(player => player.name === playerName));
            return group?.letter || group?.name?.replace(/^Grupa\s*/i, '') || '-';
        }

        function getQualifierSlotMetadata(finalQualifiers) {
            const thirdStandings = getThirdPlaceStandings();
            const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            return (finalQualifiers || []).map(qualifier => {
                if (qualifier.name === 'BYE') return { ...qualifier, seedCode: `BYE${Math.random().toString(36).slice(2, 6)}`, tag: '' };
                const pos = Number(qualifier.pos) || 0;
                const actualGroup = pos === 3 ? (findPlayerGroupLetter(qualifier.name) || qualifier.group || '-') : (qualifier.group || findPlayerGroupLetter(qualifier.name));
                if (pos === 3) {
                    const thirdIndex = thirdStandings.findIndex(player => player.name === qualifier.name);
                    const rankLetter = letters[thirdIndex >= 0 ? thirdIndex : 0] || `G${thirdIndex + 1}`;
                    return { ...qualifier, group: actualGroup, originGroup: actualGroup, seedCode: `3${rankLetter}`, tag: `3${actualGroup}` };
                }
                const tag = pos ? `${pos}${actualGroup}` : '';
                return { ...qualifier, group: actualGroup, originGroup: actualGroup, seedCode: tag || qualifier.name, tag };
            });
        }

        function getManualBracketSeedSlots() {
            if (!tournament.knockout) tournament.knockout = { rounds: [], thirdPlaceMatch: null };
            if (Array.isArray(tournament.knockout.seedSlots) && tournament.knockout.seedSlots.length) return tournament.knockout.seedSlots;
            const round1 = tournament.knockout.rounds?.[0];
            if (!round1) return [];
            const thirdStandings = getThirdPlaceStandings();
            const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            const found = new Map();
            round1.matches.forEach(match => ['p1', 'p2'].forEach(side => {
                const name = match[side];
                if (!name || name === 'BYE' || found.has(name)) return;
                const tag = match[`${side}Tag`] || '';
                const position = parseInt(tag[0], 10) || 0;
                const group = tag.slice(1) || findPlayerGroupLetter(name);
                let seedCode = tag || name;
                if (position === 3) {
                    const thirdIndex = thirdStandings.findIndex(player => player.name === name);
                    seedCode = `3${letters[thirdIndex >= 0 ? thirdIndex : 0] || 'A'}`;
                }
                found.set(name, { name, pos: position, group, originGroup: group, tag: tag || (position ? `${position}${group}` : ''), seedCode });
            }));
            tournament.knockout.seedSlots = [...found.values()];
            return tournament.knockout.seedSlots;
        }

        function clearKnockoutMatchResult(match) {
            if (!match) return;
            match.p1Score = null;
            match.p2Score = null;
            match.p1Series = 0;
            match.p2Series = 0;
            match.p1Char = '';
            match.p2Char = '';
            match.played = false;
            match.status = 'red';
            match.submissions = {};
            match.games = [];
        }

        function getKnockoutMatchWinner(match) {
            if (!match) return null;
            if (match.played && match.p1 && match.p2 && match.p1 !== 'BYE' && match.p2 !== 'BYE' && match.p1Score !== match.p2Score) {
                const p1Won = match.p1Score > match.p2Score;
                return { name: p1Won ? match.p1 : match.p2, tag: p1Won ? (match.p1Tag || '') : (match.p2Tag || ''), seedCode: p1Won ? (match.p1SeedCode || '') : (match.p2SeedCode || '') };
            }
            if (match.p1 && match.p1 !== 'BYE' && match.p2 === 'BYE') return { name: match.p1, tag: match.p1Tag || '', seedCode: match.p1SeedCode || '' };
            if (match.p2 && match.p2 !== 'BYE' && match.p1 === 'BYE') return { name: match.p2, tag: match.p2Tag || '', seedCode: match.p2SeedCode || '' };
            return null;
        }

        function setKnockoutParticipant(match, side, participant) {
            if (!match) return;
            const oldName = match[side];
            const oldTag = match[`${side}Tag`] || '';
            const nextName = participant?.name || null;
            const nextTag = participant?.tag || '';
            const nextSeedCode = participant?.seedCode || '';
            const changed = oldName !== nextName || oldTag !== nextTag || (match[`${side}SeedCode`] || '') !== nextSeedCode;
            match[side] = nextName;
            match[`${side}Tag`] = nextTag;
            match[`${side}SeedCode`] = nextSeedCode;
            if (changed) clearKnockoutMatchResult(match);
        }

        function getBracketAdvancementHTML(rIdx, mIdx, match) {
            // Finał i mecz o 3. miejsce nie otrzymują opisów typu "zwycięzca zostaje...".
            if (rIdx === '3rd') return '';
            const round = typeof rIdx === 'number' ? tournament.knockout?.rounds?.[rIdx] : null;
            if (!round || round.name === 'Finał') return '';
            const nextRound = tournament.knockout.rounds[rIdx + 1];
            const target = nextRound?.matches?.[Math.floor(mIdx / 2)];
            const destination = target ? `Mecz #${target.globalNum}` : 'kolejna runda';
            let html = `<div class="bracket-advancement">ZWYCIĘZCA → ${destination}</div>`;
            if (round.name === 'Półfinał' && tournament.knockout.thirdPlaceMatch) {
                html += `<div class="bracket-advancement loser-path">PRZEGRANY → Mecz #${tournament.knockout.thirdPlaceMatch.globalNum} o 3. miejsce</div>`;
            }
            return html;
        }

        function renderBracketTreeHTML(readOnly = false) {
            const rounds = tournament.knockout?.rounds || [];
            if (!rounds.length) return '<div class="w-full text-center py-8 text-gray-500">Drabinka pucharowa nie została jeszcze wygenerowana.</div>';

            const slotCount = Math.max(1, rounds[0]?.matches?.length || 1);
            const hasThirdPlace = !!tournament.knockout?.thirdPlaceMatch;
            const columns = rounds.length;
            let html = `<div class="bracket-tree-scroll"><div class="bracket-tree-grid" style="--bracket-cols:${columns};--bracket-slots:${slotCount};--bracket-rows:${slotCount + (hasThirdPlace ? 1 : 0)};">`;

            rounds.forEach((round, roundIndex) => {
                const headingClass = round.name === 'Finał' ? 'is-final' : '';
                html += `<div class="bracket-tree-heading ${headingClass}" style="grid-column:${roundIndex + 1};grid-row:1;">${escapeHTML(round.name)}</div>`;
                const span = Math.pow(2, roundIndex);
                (round.matches || []).forEach((match, matchIndex) => {
                    const rowStart = 2 + (matchIndex * span);
                    html += `<div class="bracket-tree-node" data-bracket-round="${roundIndex}" data-bracket-match="${matchIndex}" style="grid-column:${roundIndex + 1};grid-row:${rowStart}/span ${span};">${renderMatchCard(match, roundIndex, matchIndex, readOnly)}</div>`;
                });
            });

            if (hasThirdPlace) {
                const finalColumn = Math.max(1, columns);
                const thirdRow = slotCount + 2;
                html += `<div class="bracket-tree-node is-third" data-bracket-third="true" style="grid-column:${finalColumn};grid-row:${thirdRow};"><div class="bracket-tree-third-label">Mecz o 3. miejsce</div>${renderMatchCard(tournament.knockout.thirdPlaceMatch, '3rd', 0, readOnly)}</div>`;
            }

            return html + '</div></div>';
        }

        function drawBracketConnectors(container) {
            if (!container) return;
            container.querySelectorAll('.bracket-tree-grid').forEach(grid => {
                const oldLayer = grid.querySelector('.bracket-connector-layer');
                if (oldLayer) oldLayer.remove();

                const gridRect = grid.getBoundingClientRect();
                const width = Math.max(grid.scrollWidth, grid.offsetWidth, gridRect.width);
                const height = Math.max(grid.scrollHeight, grid.offsetHeight, gridRect.height);
                if (!width || !height || !gridRect.width) return;

                const svgNS = 'http://www.w3.org/2000/svg';
                const svg = document.createElementNS(svgNS, 'svg');
                svg.setAttribute('class', 'bracket-connector-layer');
                svg.setAttribute('width', String(width));
                svg.setAttribute('height', String(height));
                svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
                svg.setAttribute('preserveAspectRatio', 'none');

                const getNode = (roundIndex, matchIndex) => grid.querySelector(`.bracket-tree-node[data-bracket-round="${roundIndex}"][data-bracket-match="${matchIndex}"]`);
                const center = (node) => {
                    if (!node) return null;
                    const rect = node.getBoundingClientRect();
                    return {
                        left: rect.left - gridRect.left,
                        right: rect.right - gridRect.left,
                        top: rect.top - gridRect.top,
                        bottom: rect.bottom - gridRect.top,
                        midY: (rect.top + rect.bottom) / 2 - gridRect.top
                    };
                };
                const addPath = (from, toY, className) => {
                    if (!from) return;
                    const targetX = from.targetLeft;
                    if (!Number.isFinite(targetX) || targetX <= from.x) return;
                    const midX = from.x + Math.max(18, (targetX - from.x) * 0.52);
                    const path = document.createElementNS(svgNS, 'path');
                    path.setAttribute('d', `M ${from.x} ${from.y} H ${midX} V ${toY} H ${targetX}`);
                    path.setAttribute('class', `bracket-connector-path ${className || ''}`.trim());
                    svg.appendChild(path);
                };

                const roundCount = tournament.knockout?.rounds?.length || 0;
                for (let roundIndex = 0; roundIndex < roundCount - 1; roundIndex++) {
                    const matches = tournament.knockout.rounds[roundIndex].matches || [];
                    matches.forEach((match, matchIndex) => {
                        const source = center(getNode(roundIndex, matchIndex));
                        const targetIndex = Math.floor(matchIndex / 2);
                        const target = center(getNode(roundIndex + 1, targetIndex));
                        if (source && target) addPath({ x: source.right, y: source.midY, targetLeft: target.left }, target.midY, 'winner');
                    });
                }

                const semiIndex = tournament.knockout?.rounds?.findIndex(round => round.name === 'Półfinał') ?? -1;
                const thirdNode = grid.querySelector('.bracket-tree-node[data-bracket-third="true"]');
                const third = center(thirdNode);
                if (semiIndex >= 0 && third) {
                    const semiMatches = tournament.knockout.rounds[semiIndex].matches || [];
                    semiMatches.slice(0, 2).forEach((matchIndex, idx) => {
                        const source = center(getNode(semiIndex, idx));
                        if (source) addPath({ x: source.right, y: source.midY, targetLeft: third.left }, third.midY + (idx === 0 ? -9 : 9), 'loser');
                    });
                }

                grid.insertBefore(svg, grid.firstChild);
            });
        }

        function scheduleBracketConnectorDraw(container) {
            if (!container) return;
            const draw = () => drawBracketConnectors(container);
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => requestAnimationFrame(draw));
            } else {
                setTimeout(draw, 80);
            }
        }

        function getRoundNameExact(numMatches) {
            if (numMatches === 1) return 'Finał';
            if (numMatches === 2) return 'Półfinał';
            if (numMatches === 4) return '1/4 Finału';
            if (numMatches === 8) return '1/8 Finału';
            if (numMatches === 16) return '1/16 Finału';
            if (numMatches === 32) return '1/32 Finału';
            return `1/${numMatches * 2} Finału`;
        }

        function updateKnockoutProgression() {
            if (!tournament.knockout || !Array.isArray(tournament.knockout.rounds)) return;
            const rounds = tournament.knockout.rounds;

            // Zwycięzcy każdej rundy trafiają do właściwego miejsca kolejnej rundy.
            // Brak wyniku czyści poprzednio wpisany awans, a zmiana uczestnika resetuje wynik kolejnego meczu.
            for (let rIdx = 0; rIdx < rounds.length - 1; rIdx++) {
                const currentRound = rounds[rIdx];
                const nextRound = rounds[rIdx + 1];
                currentRound.matches.forEach((match, matchIndex) => {
                    if (!match.played && ((match.p1 && match.p1 !== 'BYE' && match.p2 === 'BYE') || (match.p2 && match.p2 !== 'BYE' && match.p1 === 'BYE'))) {
                        const p1Wins = match.p1 && match.p1 !== 'BYE';
                        match.p1Score = p1Wins ? 4 : 0;
                        match.p2Score = p1Wins ? 0 : 4;
                        match.played = true;
                        match.status = 'green';
                    }
                    const target = nextRound.matches[Math.floor(matchIndex / 2)];
                    if (!target) return;
                    const winner = getKnockoutMatchWinner(match);
                    setKnockoutParticipant(target, matchIndex % 2 === 0 ? 'p1' : 'p2', winner);
                });
            }

            // Przegrani półfinałów są automatycznie kierowani do meczu o 3. miejsce.
            const semiIndex = rounds.findIndex(round => round.name === 'Półfinał');
            if (semiIndex >= 0 && rounds[semiIndex].matches.length >= 2) {
                const semiMatches = rounds[semiIndex].matches;
                if (!tournament.knockout.thirdPlaceMatch) {
                    tournament.knockout.thirdPlaceMatch = { p1: null, p1Tag: '', p2: null, p2Tag: '', p1Score: null, p2Score: null, p1Series: 0, p2Series: 0, played: false, status: 'red', games: [] };
                }
                const third = tournament.knockout.thirdPlaceMatch;
                semiMatches.slice(0, 2).forEach((match, index) => {
                    let loser = null;
                    if (match.played && match.p1 && match.p2 && match.p1Score !== match.p2Score) {
                        const p1Lost = match.p1Score > match.p2Score;
                        loser = { name: p1Lost ? match.p2 : match.p1, tag: p1Lost ? (match.p2Tag || '') : (match.p1Tag || ''), seedCode: p1Lost ? (match.p2SeedCode || '') : (match.p1SeedCode || '') };
                    }
                    setKnockoutParticipant(third, index === 0 ? 'p1' : 'p2', loser);
                });
            }

            renderKnockout();
        }

        function areAllGroupMatchesPlayed() {
            if (!tournament.groups || tournament.groups.length === 0) return false;
            return tournament.groups.every(g => g.matches.every(m => m.played));
        }

        function evaluateKnockoutQualifiers() {
            if (!tournament.groups || tournament.groups.length === 0) return null;

            const gCount = tournament.groups.length;
            const groupRankings = getGroupRankings();

            let autoQualifiers = [];
            groupRankings.forEach(g => {
                if (g.first) autoQualifiers.push({ name: g.first.name, group: g.groupLetter, pos: 1 });
                if (g.second) autoQualifiers.push({ name: g.second.name, group: g.groupLetter, pos: 2 });
            });

            const numAuto = autoQualifiers.length;
            const targetSize = calculateTargetPowerOf2(numAuto);

            if (numAuto === targetSize || !tournament.enableThirdPlaceTable) {
                return { ready: true, qualifiers: autoQualifiers, targetSize, needsPlayoffs: false };
            }

            const needed3rd = Math.max(0, targetSize - numAuto);
            const thirdStandings = getThirdPlaceStandings();

            if (thirdStandings.length === 0 || thirdStandings.length <= needed3rd) {
                let allQual = [...autoQualifiers];
                thirdStandings.forEach(p => allQual.push({ name: p.name, group: p.groupLetter, pos: 3 }));
                return { ready: true, qualifiers: allQual, targetSize, needsPlayoffs: false };
            }

            const lastQual = thirdStandings[needed3rd - 1];
            const firstNonQual = thirdStandings[needed3rd];

            const isTiedOnBorder = (tournament.tiebreaker === 'diff')
                ? (lastQual.points === firstNonQual.points && lastQual.diff === firstNonQual.diff && lastQual.roundsWon === firstNonQual.roundsWon)
                : (lastQual.points === firstNonQual.points);

            if (!isTiedOnBorder) {
                let allQual = [...autoQualifiers];
                for (let i = 0; i < needed3rd; i++) {
                    allQual.push({ name: thirdStandings[i].name, group: thirdStandings[i].groupLetter, pos: 3 });
                }
                return { ready: true, qualifiers: allQual, targetSize, needsPlayoffs: false };
            }

            const clean3rdQualifiers = thirdStandings.filter(p => {
                if (tournament.tiebreaker === 'diff') {
                    return (p.points > lastQual.points) ||
                           (p.points === lastQual.points && p.diff > lastQual.diff) ||
                           (p.points === lastQual.points && p.diff === lastQual.diff && p.roundsWon > lastQual.roundsWon);
                }
                return p.points > lastQual.points;
            });

            const tiedPlayers = thirdStandings.filter(p => {
                if (tournament.tiebreaker === 'diff') {
                    return (p.points === lastQual.points && p.diff === lastQual.diff && p.roundsWon === lastQual.roundsWon);
                }
                return p.points === lastQual.points;
            });

            const remainingSpots = needed3rd - clean3rdQualifiers.length;

            return {
                ready: false,
                autoQualifiers,
                clean3rdQualifiers,
                tiedPlayers,
                remainingSpots,
                targetSize,
                needsPlayoffs: true
            };
        }

        function generatePlayoffMatches(tiedPlayers) {
            let matches = [];
            let lastGlobalNum = 0;
            if (tournament.groups) {
                tournament.groups.forEach(g => {
                    g.matches.forEach(m => {
                        if (m.globalNum > lastGlobalNum) lastGlobalNum = m.globalNum;
                    });
                });
            }

            if (tiedPlayers.length === 3) {
                const pairings = [[0, 1], [1, 2], [0, 2]];
                pairings.forEach((pair, idx) => {
                    matches.push({
                        id: `po_${idx + 1}`,
                        globalNum: lastGlobalNum + 1 + idx,
                        p1: tiedPlayers[pair[0]].name,
                        p2: tiedPlayers[pair[1]].name,
                        p1Score: null, p2Score: null,
                        p1Char: "", p2Char: "",
                        played: false, status: 'red', submissions: {}
                    });
                });
            } else {
                for (let i = 0; i < tiedPlayers.length - 1; i += 2) {
                    matches.push({
                        id: `po_${Math.floor(i / 2) + 1}`,
                        globalNum: lastGlobalNum + 1 + Math.floor(i / 2),
                        p1: tiedPlayers[i].name,
                        p2: tiedPlayers[i + 1].name,
                        p1Score: null, p2Score: null,
                        p1Char: "", p2Char: "",
                        played: false, status: 'red', submissions: {}
                    });
                }
            }

            tournament.playoffs = matches;
        }

                function advanceToKnockout() {
            if (!requireAdminAction("zatwierdzać awanse do fazy pucharowej")) return;
            generateKnockoutBracket(true);
        }

                function generateKnockoutBracket(switchTabDirect = true) {
            if (!requireAdminAction("generować drabinkę pucharową")) return;
            if (!areAllGroupMatchesPlayed()) {
                showToast("Nie wszystkie mecze grupowe zostały rozegrane!", "error");
                return;
            }

            const evalRes = evaluateKnockoutQualifiers();
            if (!evalRes) return;

            if (evalRes.needsPlayoffs) {
                const allPlayoffsPlayed = tournament.playoffs && tournament.playoffs.length > 0 && tournament.playoffs.every(m => m.played);
                if (!allPlayoffsPlayed) {
                    if (!tournament.playoffs || tournament.playoffs.length === 0) generatePlayoffMatches(evalRes.tiedPlayers);
                    tournament.status = 'playoffs';
                    saveAndSync();
                    switchTab('groups');
                    renderGroups();
                    showToast("Wykryto remis na styku awansu z 3. miejsc! Wygenerowano mecze barażowe.", "info");
                    return;
                }
            }

            let finalQualifiers = [];
            if (evalRes.needsPlayoffs && tournament.playoffs && tournament.playoffs.length > 0) {
                finalQualifiers = [
                    ...evalRes.autoQualifiers,
                    ...evalRes.clean3rdQualifiers.map(p => ({ name: p.name, group: p.groupLetter, pos: 3 }))
                ];
                tournament.playoffs.forEach(match => {
                    if (match.played) {
                        const winnerName = match.p1Score > match.p2Score ? match.p1 : match.p2;
                        finalQualifiers.push({ name: winnerName, group: findPlayerGroupLetter(winnerName), pos: 3 });
                    }
                });
            } else {
                finalQualifiers = evalRes.qualifiers;
            }

            if (!finalQualifiers || finalQualifiers.length === 0) {
                showToast("Brak graczy do utworzenia drabinki!", "error");
                return;
            }

            const targetPower = calculateTargetPowerOf2(finalQualifiers.length);
            const bracketSlots = getQualifierSlotMetadata(finalQualifiers);
            let byeIndex = 1;
            while (bracketSlots.length < targetPower) {
                bracketSlots.push({ name: 'BYE', group: '-', originGroup: '-', pos: 0, seedCode: `BYE${byeIndex++}`, tag: '' });
            }

            const numPlayers = bracketSlots.length;
            let firstRoundMatches = [];
            let firsts = bracketSlots.filter(q => q.pos === 1);
            let rest = bracketSlots.filter(q => q.pos !== 1);
            for (let i = rest.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [rest[i], rest[j]] = [rest[j], rest[i]];
            }

            const half = Math.floor(numPlayers / 2);
            for (let i = 0; i < half; i++) {
                const p1Obj = firsts[i] || rest.pop() || { name: 'BYE', seedCode: `BYE${byeIndex++}`, tag: '' };
                const p2Obj = rest.pop() || { name: 'BYE', seedCode: `BYE${byeIndex++}`, tag: '' };
                firstRoundMatches.push({
                    p1: p1Obj.name,
                    p1Tag: p1Obj.tag || '',
                    p1SeedCode: p1Obj.seedCode || '',
                    p2: p2Obj.name,
                    p2Tag: p2Obj.tag || '',
                    p2SeedCode: p2Obj.seedCode || '',
                    p1Score: null, p2Score: null,
                    p1Series: 0, p2Series: 0,
                    p1Char: '', p2Char: '',
                    played: false, status: 'red', submissions: {}, games: []
                });
            }

            const rounds = [];
            let currentMatchCount = firstRoundMatches.length;
            while (currentMatchCount >= 1) {
                let matchesForThisRound = [];
                if (rounds.length === 0) {
                    matchesForThisRound = firstRoundMatches;
                } else {
                    for (let i = 0; i < currentMatchCount; i++) {
                        matchesForThisRound.push({ p1: null, p1Tag: '', p1SeedCode: '', p2: null, p2Tag: '', p2SeedCode: '', p1Score: null, p2Score: null, p1Series: 0, p2Series: 0, p1Char: '', p2Char: '', played: false, status: 'red', submissions: {}, games: [] });
                    }
                }
                rounds.push({ name: getRoundNameExact(currentMatchCount), matches: matchesForThisRound });
                if (currentMatchCount === 1) break;
                currentMatchCount = Math.floor(currentMatchCount / 2);
            }

            let lastGroupGlobalNum = 0;
            (tournament.groups || []).forEach(group => (group.matches || []).forEach(match => { if (match.globalNum > lastGroupGlobalNum) lastGroupGlobalNum = match.globalNum; }));
            (tournament.playoffs || []).forEach(match => { if (match.globalNum > lastGroupGlobalNum) lastGroupGlobalNum = match.globalNum; });
            let globalNum = lastGroupGlobalNum + 1;
            rounds.forEach(round => {
                if (round.name !== 'Finał') round.matches.forEach(match => { match.globalNum = globalNum++; });
            });
            const thirdPlaceMatch = { p1: null, p1Tag: '', p1SeedCode: '', p2: null, p2Tag: '', p2SeedCode: '', p1Score: null, p2Score: null, p1Series: 0, p2Series: 0, played: false, status: 'red', games: [] };
            thirdPlaceMatch.globalNum = globalNum++;
            const finalRound = rounds.find(round => round.name === 'Finał');
            if (finalRound && finalRound.matches[0]) finalRound.matches[0].globalNum = globalNum++;

            tournament.knockout = { rounds, thirdPlaceMatch, seedSlots: bracketSlots.map(slot => ({ ...slot })) };
            tournament.status = 'knockout';
            updateKnockoutProgression();
            saveAndSync();
            if (switchTabDirect) switchTab('knockout');
            renderKnockout();
            showToast(`Utworzono drabinkę pucharową (${targetPower} miejsc).`, 'success');
        }

        // RĘCZNE EDYTOWANIE PAR 1. RUNDY FAZY PUCHAROWEJ
                function openManualBracketModal() {
            if (!requireAdminAction("ustawiać ręcznie drabinkę")) return;
            if (!tournament.knockout || !tournament.knockout.rounds || tournament.knockout.rounds.length === 0) {
                showToast("Najpierw wygeneruj drabinkę pucharową!", "error");
                return;
            }
            const container = document.getElementById('manualPairingsContainer');
            const round1 = tournament.knockout.rounds[0];
            const seedSlots = getManualBracketSeedSlots();
            const renderOptions = (match, side) => {
                const currentName = match[side];
                const currentSeed = match[`${side}SeedCode`];
                const currentSlot = seedSlots.find(slot => slot.seedCode === currentSeed || (slot.name === currentName && slot.tag === (match[`${side}Tag`] || '')));
                const options = [ `<option value="BYE" ${currentName === 'BYE' ? 'selected' : ''}>BYE — wolny los</option>` ];
                seedSlots.forEach(slot => {
                    options.push(`<option value="${escapeHTML(slot.seedCode)}" ${(currentSlot && currentSlot.seedCode === slot.seedCode) ? 'selected' : ''}>${escapeHTML(slot.seedCode)} — ${escapeHTML(slot.name)}${slot.tag && slot.tag !== slot.seedCode ? ` (${escapeHTML(slot.tag)} — grupa)` : ''}</option>`);
                });
                return options.join('');
            };
            container.innerHTML = round1.matches.map((match, idx) => `
                <div class="bg-tekken-bg border border-tekken-cardBorder p-3 rounded-lg grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                    <div class="space-y-1">
                        <label class="block text-[10px] text-tekken-red font-bold uppercase">Mecz #${match.globalNum} — P1</label>
                        <select id="manualP1_${idx}" class="w-full bg-tekken-card border border-tekken-cardBorder text-white text-xs p-2 rounded">${renderOptions(match, 'p1')}</select>
                    </div>
                    <div class="space-y-1">
                        <label class="block text-[10px] text-tekken-cyan font-bold uppercase">Mecz #${match.globalNum} — P2</label>
                        <select id="manualP2_${idx}" class="w-full bg-tekken-card border border-tekken-cardBorder text-white text-xs p-2 rounded">${renderOptions(match, 'p2')}</select>
                    </div>
                </div>
            `).join('');
            document.getElementById('manualBracketModal').classList.remove('hidden');
        }

        function closeManualBracketModal() {
            document.getElementById('manualBracketModal').classList.add('hidden');
        }

                function saveManualFirstRoundPairings() {
            if (!requireAdminAction("zapisywać ręczne ustawienie drabinki")) return;
            if (!tournament.knockout || !tournament.knockout.rounds) return;
            const round1 = tournament.knockout.rounds[0];
            const seedSlots = getManualBracketSeedSlots();
            const selections = [];
            round1.matches.forEach((match, idx) => {
                selections.push(document.getElementById(`manualP1_${idx}`).value, document.getElementById(`manualP2_${idx}`).value);
            });
            const chosenSeeds = selections.filter(value => value !== 'BYE');
            if (new Set(chosenSeeds).size !== chosenSeeds.length) {
                showToast('Ten sam rozstawiony zawodnik został wybrany więcej niż raz.', 'error');
                return;
            }
            round1.matches.forEach((match, idx) => {
                const p1Val = document.getElementById(`manualP1_${idx}`).value;
                const p2Val = document.getElementById(`manualP2_${idx}`).value;
                const p1Slot = seedSlots.find(slot => slot.seedCode === p1Val);
                const p2Slot = seedSlots.find(slot => slot.seedCode === p2Val);
                const nextP1 = p1Val === 'BYE' ? 'BYE' : p1Slot?.name;
                const nextP2 = p2Val === 'BYE' ? 'BYE' : p2Slot?.name;
                const changed = match.p1 !== nextP1 || match.p2 !== nextP2;
                match.p1 = nextP1;
                match.p1Tag = p1Slot?.tag || '';
                match.p1SeedCode = p1Slot?.seedCode || '';
                match.p2 = nextP2;
                match.p2Tag = p2Slot?.tag || '';
                match.p2SeedCode = p2Slot?.seedCode || '';
                if (changed) clearKnockoutMatchResult(match);
            });
            updateKnockoutProgression();
            saveAndSync();
            closeManualBracketModal();
            renderKnockout();
            showToast('Zapisano ręczne zestawienie 1. rundy według rozstawienia (1A, 2B, 3A itd.).', 'success');
        }

        function renderKnockout() {
            const container = document.getElementById('bracketTree');
            if (!container) return;
            renderSeriesSettings();

            if (!tournament.knockout || !tournament.knockout.rounds || tournament.knockout.rounds.length === 0) {
                container.innerHTML = `<div class="w-full text-center py-12 text-gray-500 font-rajdhani">Faza pucharowa nie została jeszcze wygenerowana. Kliknij "Zatwierdź i Generuj Drabinkę Pucharową" w fazie grupowej.</div>`;
                return;
            }

            container.innerHTML = renderBracketTreeHTML(false);
            scheduleBracketConnectorDraw(container);
            if (window.lucide && lucide.createIcons) lucide.createIcons();
        }

        function renderMatchCard(m, rIdx, mIdx, readOnly = false) {
            let roundObj = null;
            if (typeof rIdx === 'number' && tournament.knockout.rounds[rIdx]) roundObj = tournament.knockout.rounds[rIdx];
            const isSeriesMatch = (rIdx === '3rd') || (roundObj && (roundObj.name === 'Półfinał' || roundObj.name === 'Finał'));
            const p1Winner = m.played && m.p1Score > m.p2Score;
            const p2Winner = m.played && m.p2Score > m.p1Score;
            const p1Display = getMatchPlayerDisplayName(m.p1, 'knockout', rIdx, mIdx, 'p1');
            const p2Display = getMatchPlayerDisplayName(m.p2, 'knockout', rIdx, mIdx, 'p2');
            const p1Rank = getPlayerRankByNickname(m.p1);
            const p2Rank = getPlayerRankByNickname(m.p2);
            const hasSeriesProgress = isSeriesMatch && (m.games || []).some(game => game.played);
            let gamesBreakdownHTML = '';
            if (isSeriesMatch && m.games && m.games.length > 0) {
                const playedGames = m.games.filter(game => game.played);
                if (playedGames.length > 0) {
                    gamesBreakdownHTML = `
                        <div class="mt-2 pt-1.5 border-t border-tekken-cardBorder/60 space-y-1 text-center">
                            <div class="text-[10px] text-tekken-gold font-bold uppercase tracking-wider">Wyniki serii</div>
                            ${playedGames.map(game => `
                                <div class="grid grid-cols-3 items-center text-[10px] bg-tekken-darkBlue/80 px-2 py-0.5 rounded border border-tekken-cardBorder/40">
                                    <span class="text-tekken-cyan font-bold text-left truncate">${game.p1Char || m.p1Char || '—'}</span>
                                    <span class="text-tekken-gold font-mono font-bold text-center">${game.p1} : ${game.p2}</span>
                                    <span class="text-tekken-cyan font-bold text-right truncate">${game.p2Char || m.p2Char || '—'}</span>
                                </div>
                            `).join('')}
                        </div>
                    `;
                }
            }
            const onclickStr = rIdx === '3rd' ? `openMatchModal('thirdPlace', '3rd', 0)` : `openMatchModal('knockout', ${rIdx}, ${mIdx})`;
            const clickAttr = readOnly ? '' : `onclick="${onclickStr}"`;
            const ledClass = m.status === 'green' ? 'led-green' : m.status === 'orange' ? 'led-orange' : 'led-red';
            const cardClasses = `bracket-match-card ${m.played ? 'is-played' : ''} ${rIdx === '3rd' || (roundObj && roundObj.name === 'Finał') ? 'is-final' : ''}`;
            const showSeriesScore = isSeriesMatch && (m.played || hasSeriesProgress);
            const p1ScoreDisplay = m.played || hasSeriesProgress ? (isSeriesMatch ? (m.p1Series ?? m.p1Score ?? 0) : m.p1Score) : '-';
            const p2ScoreDisplay = m.played || hasSeriesProgress ? (isSeriesMatch ? (m.p2Series ?? m.p2Score ?? 0) : m.p2Score) : '-';

            return `
                <div ${clickAttr} class="${cardClasses} ${readOnly ? '' : 'cursor-pointer hover:border-tekken-red/70'} p-3 space-y-2 transition-all">
                    <div class="flex justify-between items-center text-xs font-rajdhani text-gray-400 border-b border-tekken-cardBorder pb-1">
                        <div class="flex items-center gap-1.5"><span class="led-indicator ${ledClass}"></span><span>Mecz #${m.globalNum}</span></div>
                        ${isSeriesMatch ? `<span class="text-[10px] text-tekken-gold font-bold">Seria: ${m.p1Series || 0} - ${m.p2Series || 0}</span>` : ''}
                    </div>
                    <div class="space-y-1.5 font-rajdhani font-semibold">
                        <div class="flex justify-between items-center px-2 py-1.5 rounded bg-tekken-card ${p1Winner ? 'border-l-4 border-tekken-gold bg-tekken-gold/10' : ''}">
                            <div class="flex items-center space-x-1.5 min-w-0">
                                ${m.p1Tag ? `<span class="text-[10px] bg-tekken-red/20 text-tekken-red px-1 rounded font-bold shrink-0">${m.p1Tag}</span>` : ''}
                                ${p1Rank !== null ? getPlayerRankBadgeHTML(p1Rank) : ''}
                                <span class="text-xs text-white truncate ${p1Winner ? 'font-bold text-tekken-gold' : ''}">${p1Display}</span>
                                ${!isSeriesMatch && m.p1Char ? `<span class="text-[9px] text-tekken-cyan font-bold">(${m.p1Char})</span>` : ''}
                            </div>
                            <span class="font-teko text-lg text-white font-bold ml-2">${p1ScoreDisplay}</span>
                        </div>
                        <div class="flex justify-between items-center px-2 py-1.5 rounded bg-tekken-card ${p2Winner ? 'border-l-4 border-tekken-gold bg-tekken-gold/10' : ''}">
                            <div class="flex items-center space-x-1.5 min-w-0">
                                ${m.p2Tag ? `<span class="text-[10px] bg-tekken-red/20 text-tekken-red px-1 rounded font-bold shrink-0">${m.p2Tag}</span>` : ''}
                                ${p2Rank !== null ? getPlayerRankBadgeHTML(p2Rank) : ''}
                                <span class="text-xs text-white truncate ${p2Winner ? 'font-bold text-tekken-gold' : ''}">${p2Display}</span>
                                ${!isSeriesMatch && m.p2Char ? `<span class="text-[9px] text-tekken-cyan font-bold">(${m.p2Char})</span>` : ''}
                            </div>
                            <span class="font-teko text-lg text-white font-bold ml-2">${p2ScoreDisplay}</span>
                        </div>
                    </div>
                    ${gamesBreakdownHTML}
                    ${getBracketAdvancementHTML(rIdx, mIdx, m)}
                </div>
            `;
        }

        // PREZENTACJA NA ŻYWO (PODGLĄD W PANELU ORGANIZATORA I EKRAN TV)
        function toggleLivePresentationMenu() {
            isLiveMenuVisible = !isLiveMenuVisible;
            const menu = document.getElementById('livePresentationMenu');
            const lbl = document.getElementById('lblLiveMenuToggle');
            if (menu) menu.classList.toggle('hidden', !isLiveMenuVisible);
            if (lbl) lbl.textContent = isLiveMenuVisible ? 'Ukryj Menu Wyboru' : 'Pokaż Menu Wyboru';
            if (isLivePresentationMode && menu && isLiveMenuVisible) scheduleLiveMenuAutoHide();
        }

        function toggleLiveFloatingMenu() {
            const menu = document.getElementById('livePresentationMenu');
            if (!menu) return;
            const isVisible = !menu.classList.contains('hidden') && !menu.classList.contains('live-menu-auto-hidden');
            if (isVisible) {
                clearTimeout(liveMenuAutoHideTimeout);
                menu.classList.add('live-menu-auto-hidden');
                isLiveMenuVisible = false;
                return;
            }
            menu.classList.remove('hidden', 'live-menu-auto-hidden');
            isLiveMenuVisible = true;
            const lbl = document.getElementById('lblLiveMenuToggle');
            if (lbl) lbl.textContent = 'Ukryj Menu Wyboru';
            scheduleLiveMenuAutoHide();
        }

        function scheduleLiveMenuAutoHide() {
            clearTimeout(liveMenuAutoHideTimeout);
            liveMenuAutoHideTimeout = setTimeout(() => {
                const menu = document.getElementById('livePresentationMenu');
                if (menu && isLivePresentationMode) menu.classList.add('live-menu-auto-hidden');
            }, 5000);
        }

        function updateLiveScrollSpeed() {
            if (isLiveAutoScrolling) {
                startLiveScrollLoop();
            }
        }

        function startLiveScrollLoop() {
            clearInterval(liveScrollInterval);
            clearTimeout(liveScrollResumeTimeout);
            const speedControl = document.getElementById('liveScrollSpeed');
            const speed = Math.max(0.5, parseFloat(speedControl ? speedControl.value : '2') || 2);
            liveScrollInterval = setInterval(() => {
                const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
                if (maxScroll <= 2) return;
                if (window.scrollY >= maxScroll - 3) {
                    clearInterval(liveScrollInterval);
                    liveScrollResumeTimeout = setTimeout(() => {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        liveScrollResumeTimeout = setTimeout(() => {
                            if (isLiveAutoScrolling) startLiveScrollLoop();
                        }, 900);
                    }, 2200);
                    return;
                }
                window.scrollBy(0, speed);
            }, 45);
        }

        function toggleLiveAutoScroll() {
            if (isLiveAutoScrolling) {
                isLiveAutoScrolling = false;
                clearInterval(liveScrollInterval);
                clearTimeout(liveScrollResumeTimeout);
                const btn = document.getElementById('btnStartLivePresentation');
                if (btn) btn.innerHTML = '<i data-lucide="play" class="w-4 h-4 inline mr-1"></i> Wznów prezentację';
                if (window.lucide && lucide.createIcons) lucide.createIcons();
                return;
            }
            isLiveAutoScrolling = true;
            if (!isLivePresentationMode) {
                isLivePresentationMode = true;
                liveScrollStartY = window.scrollY;
                document.body.classList.add('live-presentation-mode');
            }
            const menu = document.getElementById('livePresentationMenu');
            if (menu) menu.classList.remove('hidden', 'live-menu-auto-hidden');
            const floating = document.getElementById('livePresentationFloatingControls');
            if (floating) floating.classList.remove('hidden');
            const btn = document.getElementById('btnStartLivePresentation');
            if (btn) btn.innerHTML = '<i data-lucide="pause" class="w-4 h-4 inline mr-1"></i> Wstrzymaj prezentację';
            if (window.lucide && lucide.createIcons) lucide.createIcons();
            startLiveScrollLoop();
            scheduleLiveMenuAutoHide();
        }

        function stopLivePresentation() {
            isLiveAutoScrolling = false;
            isLivePresentationMode = false;
            clearInterval(liveScrollInterval);
            clearTimeout(liveScrollResumeTimeout);
            clearTimeout(liveMenuAutoHideTimeout);
            document.body.classList.remove('live-presentation-mode');
            const floating = document.getElementById('livePresentationFloatingControls');
            if (floating) floating.classList.add('hidden');
            const menu = document.getElementById('livePresentationMenu');
            if (menu) menu.classList.remove('live-menu-auto-hidden');
            const btn = document.getElementById('btnStartLivePresentation');
            if (btn) btn.innerHTML = '<i data-lucide="play" class="w-4 h-4 inline mr-1"></i> Rozpocznij prezentację';
            if (window.lucide && lucide.createIcons) lucide.createIcons();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        function syncLivePresentationWindow() {
            if (!livePresentationWindow || livePresentationWindow.closed) return;
            const container = document.getElementById('liveTabContent');
            if (!container) return;
            try {
                livePresentationWindow.__liveKnockoutRounds = (tournament.knockout?.rounds || []).map(round => ({ name: round.name, matches: (round.matches || []).map(match => ({ globalNum: match.globalNum })) }));
                bc.postMessage({ type: 'UPDATE_LIVE_PRESENTATION', html: container.innerHTML });
                livePresentationWindow.updateLiveContent(container.innerHTML);
                if (typeof livePresentationWindow.updateBranding === 'function') {
                    livePresentationWindow.updateBranding(tournament.branding || {});
                }
            } catch (e) {
                console.warn('Nie udało się odświeżyć okna prezentacji:', e);
            }
        }

        function updateLivePresentationView() {
            const container = document.getElementById('liveTabContent');
            if (!container) return;

            const showPodium = document.getElementById('chkLivePodium').checked;
            const showKnockout = document.getElementById('chkLiveKnockout').checked;
            const showGroups = document.getElementById('chkLiveGroups').checked;
            const showPlayoffs = document.getElementById('chkLivePlayoffs').checked;
            const showThirdPlace = document.getElementById('chkLiveThirdPlace').checked;

            let html = '';

            let p1st = null, p2nd = null, p3rd = null;
            if (tournament.knockout && tournament.knockout.rounds && tournament.knockout.rounds.length > 0) {
                const finalRound = tournament.knockout.rounds[tournament.knockout.rounds.length - 1];
                if (finalRound && finalRound.matches[0] && finalRound.matches[0].played) {
                    const fm = finalRound.matches[0];
                    p1st = fm.p1Score > fm.p2Score ? fm.p1 : fm.p2;
                    p2nd = fm.p1Score > fm.p2Score ? fm.p2 : fm.p1;
                }
                if (tournament.knockout.thirdPlaceMatch && tournament.knockout.thirdPlaceMatch.played) {
                    p3rd = tournament.knockout.thirdPlaceMatch.p1Score > tournament.knockout.thirdPlaceMatch.p2Score ? tournament.knockout.thirdPlaceMatch.p1 : tournament.knockout.thirdPlaceMatch.p2;
                }
            }

            if (showPodium && p1st && p2nd && p3rd) {
                html += `
                    <div data-live-section="podium" class="live-screen-section bg-gradient-to-r from-yellow-950/40 via-red-950/40 to-cyan-950/40 border-2 border-tekken-gold/60 rounded-2xl p-6 text-center space-y-4 shadow-2xl">
                        <h2 class="font-teko text-4xl text-tekken-gold uppercase tracking-widest animate-pulse">👑 OFICJALNE PODIUM TURNIEJU 👑</h2>
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                            <div class="order-2 sm:order-1 bg-tekken-card border border-slate-400 p-4 rounded-xl space-y-1 min-w-0">
                                <div class="text-slate-300 font-teko text-2xl">🥈 2. MIEJSCE</div>
                                <div class="font-bold text-white text-lg truncate">${p2nd}</div>
                            </div>
                            <div class="order-1 sm:order-2 bg-gradient-to-b from-yellow-500/25 to-yellow-950/80 border-2 border-tekken-gold p-6 rounded-xl space-y-1 shadow-2xl min-w-0 sm:scale-105">
                                <div class="text-tekken-gold font-teko text-4xl">🏆 1. MIEJSCE</div>
                                <div class="font-bold text-yellow-300 text-2xl uppercase tracking-wider truncate">${p1st}</div>
                            </div>
                            <div class="order-3 sm:order-3 bg-tekken-card border border-amber-700 p-4 rounded-xl space-y-1 min-w-0">
                                <div class="text-amber-500 font-teko text-2xl">🥉 3. MIEJSCE</div>
                                <div class="font-bold text-white text-lg truncate">${p3rd}</div>
                            </div>
                        </div>
                    </div>
                `;
            }

            if (showKnockout && tournament.knockout && tournament.knockout.rounds && tournament.knockout.rounds.length > 0) {
                html += `
                    <div data-live-section="knockout" class="live-screen-section space-y-4">
                        <h3 class="font-teko text-3xl text-tekken-red uppercase tracking-wider border-b border-tekken-cardBorder pb-1">Drabinka Pucharowa (Szczegółowa)</h3>
                        ${renderBracketTreeHTML(true)}
                    </div>
                `;
            }

            if (showGroups && tournament.groups && tournament.groups.length > 0) {
                html += `
                    <div data-live-section="groups" class="live-screen-section space-y-4">
                        <h3 class="font-teko text-3xl text-tekken-gold uppercase tracking-wider border-b border-tekken-cardBorder pb-1">Wyniki Grupowe i Szczegóły Meczy</h3>
                        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
                            ${tournament.groups.map(g => {
                                let sorted = [...g.players].sort((a,b) => sortPlayersInGroup(a,b,g));
                                return `
                                    <div class="bg-tekken-card border border-tekken-cardBorder rounded-xl p-4 space-y-3 shadow-lg">
                                        <h4 class="font-teko text-2xl text-tekken-cyan border-b border-tekken-cardBorder pb-1">${g.name}</h4>
                                        <table class="w-full text-xs font-rajdhani">
                                            <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                                <tr>
                                                    <th class="py-1 px-1">#</th>
                                                    <th class="py-1 px-1">Gracz</th>
                                                    <th class="py-1 px-1 text-center">Ranga</th>
                                                    <th class="py-1 px-1 text-center">M</th>
                                                    <th class="py-1 px-1 text-center">Z</th>
                                                    <th class="py-1 px-1 text-center">P</th>
                                                    <th class="py-1 px-1 text-center">R+</th>
                                                    <th class="py-1 px-1 text-center">R-</th>
                                                    <th class="py-1 px-1 text-center">(+/-)</th>
                                                    <th class="py-1 px-1 text-center text-tekken-gold">Pkt</th>
                                                </tr>
                                            </thead>
                                            <tbody class="divide-y divide-tekken-cardBorder">
                                                ${sorted.map((p, idx) => `
                                                    <tr class="${idx < 2 ? 'bg-tekken-cyan/10 font-bold' : ''}">
                                                        <td class="py-1 px-1 font-teko text-sm text-tekken-gold">${idx + 1}</td>
                                                        <td class="py-1 px-1 text-white truncate font-bold">${p.name}</td>
                                                        <td class="py-1 px-1 text-center">${getPlayerRankBadgeHTML(p.rank)}</td>
                                                        <td class="py-1 px-1 text-center">${p.wins + p.losses}</td>
                                                        <td class="py-1 px-1 text-center text-emerald-400">${p.wins}</td>
                                                        <td class="py-1 px-1 text-center text-rose-400">${p.losses}</td>
                                                        <td class="py-1 px-1 text-center">${p.roundsWon}</td>
                                                        <td class="py-1 px-1 text-center">${p.roundsLost}</td>
                                                        <td class="py-1 px-1 text-center ${p.diff > 0 ? 'text-emerald-400' : p.diff < 0 ? 'text-rose-400' : 'text-gray-300'}">${p.diff > 0 ? '+' + p.diff : p.diff}</td>
                                                        <td class="py-1 px-1 text-center text-tekken-gold font-bold">${p.points}</td>
                                                    </tr>
                                                `).join('')}
                                            </tbody>
                                        </table>
                                        <div class="space-y-2 pt-2 border-t border-tekken-cardBorder">
                                            <div class="font-teko text-lg text-tekken-gold uppercase">Wszystkie mecze grupy (${(g.matches || []).length})</div>
                                            <div class="live-group-matches">
                                                ${(g.matches || []).map(match => `
                                                    <div class="live-group-match-row">
                                                        <div class="min-w-0 text-right"><div class="text-xs font-bold text-white break-words">${escapeHTML(match.p1)}</div>${match.p1Char ? `<div class="text-[9px] text-tekken-cyan">${escapeHTML(match.p1Char)}</div>` : ''}</div>
                                                        <div class="live-match-score ${match.played ? 'text-tekken-gold' : 'text-gray-500'}">${match.played ? `${match.p1Score} : ${match.p2Score}` : `#${match.globalNum}`}
                                                            <div class="text-[8px] uppercase font-rajdhani ${match.played ? 'text-emerald-400' : 'text-gray-500'}">${match.played ? 'Rozegrany' : 'Oczekuje'}</div>
                                                        </div>
                                                        <div class="min-w-0"><div class="text-xs font-bold text-white break-words">${escapeHTML(match.p2)}</div>${match.p2Char ? `<div class="text-[9px] text-tekken-cyan">${escapeHTML(match.p2Char)}</div>` : ''}</div>
                                                    </div>
                                                `).join('')}
                                            </div>
                                        </div>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                `;
            }

            if (showPlayoffs && tournament.playoffs && tournament.playoffs.length > 0) {
                html += `
                    <div data-live-section="playoffs" class="live-screen-section space-y-4">
                        <h3 class="font-teko text-3xl text-tekken-red uppercase border-b border-tekken-cardBorder pb-1">Mecze Barażowe</h3>
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                            ${tournament.playoffs.map(m => `
                                <div class="bg-tekken-card border border-tekken-red rounded-xl p-3 flex justify-between items-center">
                                    <div>
                                        <span class="text-xs text-tekken-gold font-bold">Mecz Barażowy #${m.globalNum}</span>
                                        <div class="text-sm font-bold text-white"><span class="text-tekken-red">${m.p1}</span> vs <span class="text-tekken-cyan">${m.p2}</span></div>
                                    </div>
                                    <span class="font-teko text-2xl font-bold text-white bg-tekken-darkBlue px-3 py-1 rounded border border-tekken-cardBorder">
                                        ${m.played ? `${m.p1Score} : ${m.p2Score}` : 'OCZEKUJE'}
                                    </span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            }

            if (showThirdPlace && tournament.enableThirdPlaceTable && tournament.groups && tournament.groups.length > 0) {
                const thirdStandings = getThirdPlaceStandings();
                if (thirdStandings.length > 0) {
                    html += `
                        <div data-live-section="thirdPlace" class="live-screen-section space-y-4">
                            <h3 class="font-teko text-3xl text-tekken-gold uppercase border-b border-tekken-cardBorder pb-1">Zbiorcza Tabela 3. Miejsc</h3>
                            <div class="bg-tekken-card border border-tekken-gold/40 rounded-xl p-4">
                                <table class="w-full text-xs font-rajdhani">
                                    <thead class="text-gray-400 border-b border-tekken-cardBorder uppercase">
                                        <tr>
                                            <th class="py-1.5 px-2">#</th>
                                            <th class="py-1.5 px-2">Gracz</th>
                                            <th class="py-1.5 px-2">Grupa</th>
                                            <th class="py-1.5 px-2 text-center">Ranga</th>
                                            <th class="py-1.5 px-2 text-center">M</th>
                                            <th class="py-1.5 px-2 text-center">Z</th>
                                            <th class="py-1.5 px-2 text-center">P</th>
                                            <th class="py-1.5 px-2 text-center text-tekken-gold">Pkt</th>
                                            <th class="py-1.5 px-2 text-center">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody class="divide-y divide-tekken-cardBorder font-semibold">
                                        ${thirdStandings.map((p, idx) => `
                                            <tr>
                                                <td class="py-1.5 px-2 text-tekken-gold font-teko text-base">${idx + 1}</td>
                                                <td class="py-1.5 px-2 text-white font-bold">${p.name}</td>
                                                <td class="py-1.5 px-2 text-tekken-cyan">${p.groupLetter}</td>
                                                <td class="py-1.5 px-2 text-center">${getPlayerRankBadgeHTML(p.rank)}</td>
                                                <td class="py-1.5 px-2 text-center">${p.wins + p.losses}</td>
                                                <td class="py-1.5 px-2 text-center text-emerald-400">${p.wins}</td>
                                                <td class="py-1.5 px-2 text-center text-rose-400">${p.losses}</td>
                                                <td class="py-1.5 px-2 text-center text-tekken-gold font-bold">${p.points}</td>
                                                <td class="py-1.5 px-2 text-center">${(() => { const status = getThirdPlacePlayerStatus(p.name, idx, Math.max(0, calculateTargetPowerOf2(tournament.groups.length * 2) - tournament.groups.length * 2), thirdStandings); return `<span class="text-[9px] font-bold px-2 py-0.5 rounded border uppercase ${status.className}">${status.label}</span>`; })()}</td>
                                            </tr>
                                        `).join('')}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    `;
                }
            }

            container.innerHTML = html || '<div class="text-center py-8 text-gray-500">Brak wybranych sekcji do wyświetlenia. Skorzystaj z menu opcji.</div>';
            scheduleBracketConnectorDraw(container);
            if (livePresentationWindow && !livePresentationWindow.closed) {
                try { livePresentationWindow.__liveKnockoutRounds = (tournament.knockout?.rounds || []).map(round => ({ name: round.name, matches: (round.matches || []).map(match => ({ globalNum: match.globalNum })) })); } catch (e) {}
            }
            if (window.lucide && lucide.createIcons) lucide.createIcons();
            syncLivePresentationWindow();
        }

                function exportToCSV() {
            if (!requireAdminAction("eksportować dane uczestników")) return;
            if (!tournament.players || tournament.players.length === 0) {
                showToast("Brak danych turnieju do eksportu", "error");
                return;
            }

            let csv = "\uFEFFXIII TURNIEJ W TEKKEN 7 - PEŁNY RAPORT TURNIEJOWY\n";
            csv += `Organizator: Michał „Majsik” Długaszewski | Pub Salonik 28.11.2026r.\n\n`;

            csv += "=== ZAREJESTROWANI UCZESTNICY ===\n";
            csv += "Lp.;Nazwa Gracza;Status;Ranga;Grupa Ręczna\n";
            tournament.players.forEach((p, i) => {
                const rankText = p.rank === 0 ? "DEBIUT" : `#${p.rank}`;
                csv += `${i + 1};${p.name};${p.status};${rankText};${p.manualGroup || 'Auto'}\n`;
            });
            csv += "\n";

            if (tournament.groups && tournament.groups.length > 0) {
                csv += "=== FAZA GRUPOWA ===\n\n";
                tournament.groups.forEach(g => {
                    csv += `--- ${g.name} ---\n`;
                    csv += "Pozycja;Gracz;Ranga;M;Z;P;R+;R-;(+/-);Pkt\n";
                    let sorted = [...g.players].sort((a, b) => sortPlayersInGroup(a, b, g));
                    sorted.forEach((p, idx) => {
                        const rText = p.rank === 0 ? "DEBIUT" : `#${p.rank}`;
                        csv += `${idx + 1};${p.name};${rText};${p.wins + p.losses};${p.wins};${p.losses};${p.roundsWon};${p.roundsLost};${p.diff};${p.points}\n`;
                    });

                    csv += "\nMecze w grupie:\n";
                    csv += "Mecz #;Gracz 1;Postać P1;Wynik P1;Wynik P2;Postać P2;Gracz 2;Status\n";
                    g.matches.forEach(m => {
                        csv += `${m.globalNum};${m.p1};${m.p1Char || '-'};${m.played ? m.p1Score : '-'};${m.played ? m.p2Score : '-'};${m.p2Char || '-'};${m.p2};${m.played ? 'Rozegrany' : 'Oczekuje'}\n`;
                    });
                    csv += "\n";
                });
            }

            if (tournament.surveys && tournament.surveys.length > 0) {
                csv += "=== STATYSTYKI ANKIET ===\n";
                csv += `Liczba Głosów;${tournament.surveys.length}\n`;
                const sumOrg = tournament.surveys.reduce((acc, v) => acc + v.org, 0);
                const sumApp = tournament.surveys.reduce((acc, v) => acc + v.app, 0);
                csv += `Średnia Ocena Organizacji;${(sumOrg / tournament.surveys.length).toFixed(2)}\n`;
                csv += `Średnia Ocena Aplikacji;${(sumApp / tournament.surveys.length).toFixed(2)}\n`;
            }

            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'XIII_Tekken_7_Turniej_Raport.csv';
            document.body.appendChild(a);
            a.click();
            a.remove();
            showToast("Wyeksportowano raport CSV (Excel)!", "success");
        }

                function exportData() {
            if (!requireAdminAction("eksportować pełną bazę turnieju")) return;
            const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(tournament, null, 2));
            const dl = document.createElement('a');
            dl.setAttribute("href", dataStr);
            dl.setAttribute("download", "tekken7_turniej_backup.json");
            document.body.appendChild(dl);
            dl.click();
            dl.remove();
            showToast("Wyeksportowano kopię JSON", "success");
        }

                function importData(e) {
            if (!requireAdminAction("importować bazę turnieju")) return;
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = function(evt) {
                try {
                    const parsed = JSON.parse(evt.target.result);
                    normalizeTournamentData(parsed);
                    tournament = parsed;
                    saveAndSync();
                    renderApp();
                    showToast("Zaimportowano turniej pomyślnie!", "success");
                } catch(err) {
                    showToast("Błąd pliku JSON!", "error");
                }
            };
            reader.readAsText(file);
        }

                function resetTournament() {
            if (!requireAdminAction("resetować turniej")) return;
            if (confirm("Czy na pewno chcesz zresetować cały turniej? Wszystkie utworzone konta graczy, mecze i ankiety zostaną bezpowrotnie usunięte.")) {
                localStorage.removeItem('tekken7_tournament');
                localStorage.removeItem('loggedPlayerId');
                if (db) {
                    try {
                        const tx = db.transaction('store', 'readwrite');
                        tx.objectStore('store').delete('current_tournament');
                    } catch(e) {}
                }
                tournament = {
                    players: [],
                    customCharacters: [],
                    enforceUniqueChars: true,
                    assignmentMode: 'auto',
                    groupCapacity: 4,
                    customGroupCount: 0,
                    enableThirdPlaceTable: true,
                    playerBracketVisible: true,
                    tiebreaker: 'diff',
                    groups: [],
                    playoffs: [],
                    knockout: { rounds: [], thirdPlaceMatch: null },
                    surveys: [],
                    status: 'setup'
                };
                loggedPlayer = null;
                selectedPlayerGroup = null;
                saveAndSync();
                renderApp();
                switchTab('setup');
                showToast("Zresetowano turniej - usunięto wszystkie konta i mecze", "info");
            }
        }

        function renderApp() {
            renderSetup();
            if (tournament.groups && tournament.groups.length > 0) renderGroups();
            if (tournament.knockout && tournament.knockout.rounds && tournament.knockout.rounds.length > 0) renderKnockout();
            if (appRole === 'player') renderPlayerPanel();
            if (livePresentationWindow && !livePresentationWindow.closed) updateLivePresentationView();
        }

        function openLiveWindow() {
            if (!isAdminLoggedIn) {
                showToast("Uruchomienie Zewnętrznego Okna TV jest dostępne tylko dla organizatora!", "error");
                return;
            }

            updateLivePresentationView();
            const liveWin = window.open('', 'TekkenLiveDisplay', 'width=1280,height=720');
            if (!liveWin) {
                showToast("Zablokowano pop-up! Zezwól na okna wyskakujące w przeglądarce.", "error");
                return;
            }
            livePresentationWindow = liveWin;
            const liveBranding = tournament.branding || { mode: 'system', roman: 'SYS', title: 'System zarządzania', accent: 'turniejem', subtitle: 'PLATFORMA TURNIEJOWA' };
            const liveSystemMode = liveBranding.mode !== 'event';
            const liveRoman = escapeHTML(liveSystemMode ? 'SYS' : (liveBranding.roman || 'XIII'));
            const liveTitle = escapeHTML(liveSystemMode ? 'System zarządzania' : `${liveBranding.roman || 'XIII'} ${liveBranding.title || 'Turniej'}`);
            const liveAccent = escapeHTML(liveSystemMode ? 'turniejem' : (liveBranding.accent || 'w Tekken 7'));
            const liveSubtitle = escapeHTML(liveSystemMode ? 'PLATFORMA TURNIEJOWA' : (liveBranding.subtitle || ''));

            const liveHTML = `<!DOCTYPE html>
<html lang="pl" class="dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${liveTitle} ${liveAccent} - EKRAN NA ŻYWO</title>
    <script src="https://cdn.tailwindcss.com"><\/script>
    <script>
        tailwind.config = {
            darkMode: 'class',
            theme: { extend: {
                colors: { tekken: { bg: '#0a0a0f', card: '#12121a', cardBorder: '#232333', red: '#e6002e', cyan: '#00f0ff', gold: '#ffd700', darkBlue: '#0d1117' } },
                fontFamily: { teko: ['Teko', 'sans-serif'], rajdhani: ['Rajdhani', 'sans-serif'] }
            } }
        };
    <\/script>
    <link href="https://fonts.googleapis.com/css2?family=Teko:wght@400;600;700&family=Rajdhani:wght@500;600;700&display=swap" rel="stylesheet">
    <style>
        * { box-sizing: border-box; }
        html { scroll-behavior: smooth; }
        body { margin: 0; padding: 22px; background: #050508; color: #e2e8f0; font-family: 'Rajdhani', sans-serif; overflow-y: auto; }
        .font-teko { font-family: 'Teko', sans-serif; }
        .live-topbar { display:flex; align-items:center; gap:14px; border-bottom:1px solid rgba(230,0,46,.45); padding:0 0 14px; margin:0 0 26px; }
        .live-logo { width:46px; height:46px; display:flex; align-items:center; justify-content:center; background:#e6002e; color:white; font-size:28px; font-weight:700; }
        .live-menu-trigger { position:fixed; top:16px; right:16px; z-index:120; width:46px; height:46px; border-radius:12px; border:1px solid #00f0ff; background:rgba(18,18,26,.96); color:#00f0ff; font-size:20px; cursor:pointer; box-shadow:0 12px 35px rgba(0,0,0,.55); }
        .live-menu { position:fixed; top:70px; right:16px; z-index:119; width:min(390px,calc(100vw - 32px)); max-height:calc(100vh - 88px); overflow-y:auto; background:linear-gradient(145deg,#171722,#0b0d14); border:1px solid rgba(0,240,255,.35); border-radius:18px; padding:18px; box-shadow:0 24px 70px rgba(0,0,0,.78); transition:opacity .2s,transform .2s,visibility .2s; }
        .live-menu.hidden-auto { opacity:0; visibility:hidden; transform:translateY(-8px); pointer-events:none; }
        .live-menu-header { display:flex; align-items:center; gap:11px; padding-bottom:13px; margin-bottom:13px; border-bottom:1px solid #2b2b3d; }
        .live-menu-kicker { color:#00f0ff; font-size:9px; font-weight:900; letter-spacing:2px; text-transform:uppercase; }
        .live-menu-title { color:#fff; font-family:'Teko',sans-serif; font-size:23px; font-weight:700; line-height:1; letter-spacing:.8px; text-transform:uppercase; }
        .live-menu-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
        .live-menu-option { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:48px; padding:9px 10px; border:1px solid #303044; border-radius:10px; background:#090b12; color:#e2e8f0; font-size:11px; font-weight:900; line-height:1.2; text-transform:uppercase; cursor:pointer; }
        .live-menu-option:hover { border-color:rgba(0,240,255,.55); background:rgba(0,240,255,.06); }
        .live-menu-option input { width:16px; height:16px; flex:0 0 16px; accent-color:#00d9e8; }
        .live-menu-speed { display:flex; align-items:center; justify-content:space-between; gap:9px; margin-top:13px; padding:11px 10px; border:1px solid #303044; border-radius:10px; background:#090b12; color:#cbd5e1; font-size:11px; font-weight:900; text-transform:uppercase; }
        .live-menu-speed input { width:112px; accent-color:#00d9e8; }
        .live-menu-speed b { min-width:20px; text-align:center; color:#00f0ff; font-size:14px; }
        .live-menu-actions { display:flex; gap:8px; margin-top:12px; }
        .live-menu button { padding:9px 11px; border-radius:9px; font-size:10px; font-weight:900; text-transform:uppercase; cursor:pointer; letter-spacing:.4px; }
        .live-content { display:flex; flex-direction:column; gap:36px; width:100%; }
        .live-content table { border-collapse:collapse; }
        .live-topbar { position:sticky; top:0; z-index:80; background:rgba(5,5,8,.97); backdrop-filter:blur(12px); padding-top:6px; }
        .bracket-round-column { min-width:290px; flex:1 1 290px; padding:14px; border:1px solid rgba(0,240,255,.22); border-radius:14px; background:linear-gradient(180deg,rgba(18,18,26,.99),rgba(9,11,17,.99)); box-shadow:0 18px 42px rgba(0,0,0,.34); position:relative; }
        .bracket-round-column:not(:last-child)::after { content:""; position:absolute; top:50%; right:-25px; width:24px; border-top:2px solid rgba(0,240,255,.34); }
        .bracket-match-card { border-radius:14px; border:1px solid rgba(55,65,81,.85); background:linear-gradient(145deg,rgba(5,5,8,.99),rgba(13,17,27,.99)); box-shadow:0 8px 20px rgba(0,0,0,.24); }
        .bracket-match-card.is-played { border-color:rgba(16,185,129,.45); }
        .bracket-match-card.is-final { border-color:rgba(230,0,46,.65); box-shadow:0 0 22px rgba(230,0,46,.14); }
        .bracket-advancement { margin-top:9px; padding:8px 10px; border-radius:8px; border:1px dashed rgba(0,240,255,.4); background:rgba(0,240,255,.07); color:#a5f3fc; font-size:11px; line-height:1.4; font-weight:800; text-align:center; }
        .bracket-advancement .loser-path { display:block; margin-top:5px; color:#fcd34d; }
        .bracket-tree-scroll { width:100%; max-width:100%; overflow-x:auto; overflow-y:hidden; padding:12px 8px 26px; }
        .bracket-tree-grid { position:relative; isolation:isolate; display:grid; grid-template-columns:repeat(var(--bracket-cols),minmax(286px,320px)); grid-template-rows:44px repeat(var(--bracket-rows),minmax(158px,auto)); column-gap:56px; row-gap:12px; align-items:stretch; width:max-content; min-width:100%; padding:8px 34px 16px 12px; }
        .bracket-tree-heading { position:relative; z-index:3; display:flex; align-items:center; justify-content:center; padding:7px 12px; border:1px solid rgba(0,240,255,.25); border-radius:10px; background:linear-gradient(135deg,rgba(0,240,255,.12),rgba(18,18,26,.98)); color:#67e8f9; font-family:'Teko',sans-serif; font-size:23px; line-height:1; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; text-align:center; }
        .bracket-tree-heading.is-final { border-color:rgba(230,0,46,.58); background:linear-gradient(135deg,rgba(230,0,46,.18),rgba(18,18,26,.98)); color:#fb7185; }
        .bracket-tree-node { position:relative; z-index:2; align-self:center; width:100%; min-width:0; }
        .bracket-tree-node .bracket-match-card { width:100%; }
        .bracket-tree-node.is-third { display:flex; flex-direction:column; justify-content:center; gap:7px; }
        .bracket-tree-third-label { color:#fcd34d; font-family:'Teko',sans-serif; font-size:20px; font-weight:700; letter-spacing:1px; text-transform:uppercase; text-align:center; border-bottom:1px solid rgba(255,215,0,.32); padding-bottom:4px; }
        .bracket-tree-node.is-third .bracket-match-card { border-color:rgba(255,215,0,.48); }
        .bracket-connector-layer { position:absolute; inset:0; z-index:1; overflow:visible; pointer-events:none; }
        .bracket-connector-path { fill:none; stroke:rgba(0,240,255,.72); stroke-width:2.4; stroke-linecap:round; stroke-linejoin:round; filter:drop-shadow(0 0 3px rgba(0,240,255,.25)); }
        .bracket-connector-path.loser { stroke:rgba(251,191,36,.78); stroke-dasharray:6 5; }
        .live-group-matches { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr)); gap:8px; }
        .live-group-match-row { display:grid; grid-template-columns:minmax(0,1fr) 92px minmax(0,1fr); align-items:center; gap:8px; padding:9px 10px; border:1px solid rgba(35,35,51,.95); border-radius:10px; background:rgba(5,5,8,.78); }
        .live-group-match-row .live-match-score { text-align:center; font-family:'Teko',sans-serif; font-size:22px; font-weight:700; }
        @media(max-width:700px) { body { padding:12px; } .live-title { font-size:25px !important; } .bracket-round-column { min-width:260px; } .bracket-round-column:not(:last-child)::after { display:none; } }
    </style>
</head>
<body>
    <header class="live-topbar">
        <div id="liveWindowLogo" class="live-logo font-teko">${liveRoman}</div>
        <div>
            <h1 class="live-title font-teko" style="font-size:38px;line-height:1;font-weight:700;text-transform:uppercase;letter-spacing:3px;color:#fff;margin:0"><span id="liveWindowTitlePrefix">${liveTitle}</span> <span id="liveWindowTitleAccent" style="color:#e6002e">${liveAccent}</span></h1>
            <p id="liveWindowSubtitle" style="font-size:12px;color:#ffd700;font-weight:700;text-transform:uppercase;letter-spacing:2px;margin:4px 0 0">${liveSubtitle}</p>
        </div>
    </header>
    <button class="live-menu-trigger" onclick="toggleLiveMenu()" title="Ustawienia prezentacji">⚙</button>
    <aside id="liveMenu" class="live-menu">
        <div class="live-menu-header">
            <div style="width:36px;height:36px;display:flex;align-items:center;justify-content:center;border-radius:10px;background:rgba(0,240,255,.1);border:1px solid rgba(0,240,255,.3);font-size:18px">⚙️</div>
            <div><div class="live-menu-kicker">Live display • konfiguracja</div><div class="live-menu-title">Ustawienia ekranu</div></div>
        </div>
        <div class="live-menu-grid">
            <label class="live-menu-option"><span>🏆 Podium turnieju</span><input type="checkbox" data-section="podium" checked onchange="toggleSection('podium',this.checked)"></label>
            <label class="live-menu-option"><span>🌳 Drabinka pucharowa</span><input type="checkbox" data-section="knockout" checked onchange="toggleSection('knockout',this.checked)"></label>
            <label class="live-menu-option"><span>⚔️ Grupy i mecze</span><input type="checkbox" data-section="groups" checked onchange="toggleSection('groups',this.checked)"></label>
            <label class="live-menu-option"><span>🔥 Mecze barażowe</span><input type="checkbox" data-section="playoffs" checked onchange="toggleSection('playoffs',this.checked)"></label>
            <label class="live-menu-option"><span>🥉 Tabela 3. miejsc</span><input type="checkbox" data-section="thirdPlace" checked onchange="toggleSection('thirdPlace',this.checked)"></label>
        </div>
        <div class="live-menu-speed"><span>Prędkość przewijania</span><input id="liveSpeed" type="range" min="1" max="10" value="3" oninput="updateSpeedLabel()"><b id="liveSpeedLabel">3</b></div>
        <div class="live-menu-actions">
            <button onclick="toggleAutoScroll()" style="background:#0099a6;color:#000;flex:1">▶ Start / pauza</button>
            <button onclick="exitPresentation()" style="background:#991b1b;color:#fff;flex:1">✕ Wyjdź</button>
        </div>
    </aside>
    <main id="liveContent" class="live-content"></main>
    <script>
        let autoScrollTimer = null;
        let resumeTimer = null;
        let menuTimer = null;
        let autoScrolling = false;
        let speed = 3;
        function drawBracketConnectors() {
            document.querySelectorAll('.bracket-tree-grid').forEach(grid => {
                const oldLayer = grid.querySelector('.bracket-connector-layer');
                if (oldLayer) oldLayer.remove();
                const gridRect = grid.getBoundingClientRect();
                const width = Math.max(grid.scrollWidth, grid.offsetWidth, gridRect.width);
                const height = Math.max(grid.scrollHeight, grid.offsetHeight, gridRect.height);
                if (!width || !height || !gridRect.width) return;
                const ns = 'http://www.w3.org/2000/svg';
                const svg = document.createElementNS(ns, 'svg');
                svg.setAttribute('class', 'bracket-connector-layer');
                svg.setAttribute('width', String(width));
                svg.setAttribute('height', String(height));
                svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
                const getNode = (r, m) => grid.querySelector('.bracket-tree-node[data-bracket-round="' + r + '"][data-bracket-match="' + m + '"]');
                const box = node => {
                    if (!node) return null;
                    const rect = node.getBoundingClientRect();
                    return { left: rect.left - gridRect.left, right: rect.right - gridRect.left, y: (rect.top + rect.bottom) / 2 - gridRect.top };
                };
                const pathTo = (source, targetLeft, targetY, cls) => {
                    if (!source || targetLeft <= source.right) return;
                    const midX = source.right + Math.max(18, (targetLeft - source.right) * .52);
                    const path = document.createElementNS(ns, 'path');
                    path.setAttribute('d', 'M ' + source.right + ' ' + source.y + ' H ' + midX + ' V ' + targetY + ' H ' + targetLeft);
                    path.setAttribute('class', 'bracket-connector-path ' + cls);
                    svg.appendChild(path);
                };
                const rounds = window.__liveKnockoutRounds || [];
                for (let r = 0; r < rounds.length - 1; r++) {
                    (rounds[r].matches || []).forEach((match, m) => {
                        const source = box(getNode(r, m));
                        const target = box(getNode(r + 1, Math.floor(m / 2)));
                        if (source && target) pathTo(source, target.left, target.y, 'winner');
                    });
                }
                const semiIndex = rounds.findIndex(round => round.name === 'Półfinał');
                const thirdNode = box(grid.querySelector('.bracket-tree-node[data-bracket-third="true"]'));
                if (semiIndex >= 0 && thirdNode) {
                    (rounds[semiIndex].matches || []).slice(0, 2).forEach((match, index) => {
                        const source = box(getNode(semiIndex, index));
                        if (source) pathTo(source, thirdNode.left, thirdNode.y + (index === 0 ? -9 : 9), 'loser');
                    });
                }
                grid.insertBefore(svg, grid.firstChild);
            });
        }
        function scheduleBracketConnectorDraw() {
            requestAnimationFrame(() => requestAnimationFrame(drawBracketConnectors));
        }
        function updateLiveContent(html) {
            const container = document.getElementById('liveContent');
            if (!container) return;
            const wasNearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 80;
            container.innerHTML = html || '<div style="text-align:center;padding:50px;color:#9ca3af">Oczekiwanie na dane turnieju...</div>';
            applySectionVisibility();
            scheduleBracketConnectorDraw();
            if (wasNearBottom && autoScrolling) window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        function renderLive(data) {
            if (typeof data === 'string') {
                updateLiveContent(data);
            } else if (data && typeof data.html === 'string') {
                updateLiveContent(data.html);
            }
        }
        function updateBranding(branding) {
            const data = branding || {};
            const systemMode = data.mode !== 'event';
            const roman = String(systemMode ? 'SYS' : (data.roman || 'XIII'));
            const title = String(systemMode ? 'System zarządzania' : (data.title || 'Turniej'));
            const accent = String(systemMode ? 'turniejem' : (data.accent || 'w Tekken 7'));
            const subtitle = String(systemMode ? 'PLATFORMA TURNIEJOWA' : (data.subtitle || ''));
            const logo = document.getElementById('liveWindowLogo');
            const titlePrefix = document.getElementById('liveWindowTitlePrefix');
            const titleAccent = document.getElementById('liveWindowTitleAccent');
            const subtitleEl = document.getElementById('liveWindowSubtitle');
            if (logo) logo.textContent = roman;
            if (titlePrefix) titlePrefix.textContent = roman + ' ' + title;
            if (titleAccent) titleAccent.textContent = accent;
            if (subtitleEl) subtitleEl.textContent = subtitle;
            document.title = roman + ' ' + title + ' ' + accent + ' - EKRAN NA ŻYWO';
        }
        function applySectionVisibility() {
            document.querySelectorAll('[data-live-section]').forEach(section => {
                const key = section.getAttribute('data-live-section');
                const checkbox = Array.from(document.querySelectorAll('.live-menu input[data-section]')).find(input => input.dataset.section === key);
                if (checkbox) section.style.display = checkbox.checked ? '' : 'none';
            });
        }
        function toggleSection(name, visible) {
            document.querySelectorAll('[data-live-section]').forEach(el => { if (el.getAttribute('data-live-section') === name) el.style.display = visible ? '' : 'none'; });
            if (visible && name === 'knockout') scheduleBracketConnectorDraw();
            scheduleMenuHide();
        }
        function toggleLiveMenu() {
            const menu = document.getElementById('liveMenu');
            menu.classList.remove('hidden-auto');
            scheduleMenuHide();
        }
        function scheduleMenuHide() {
            clearTimeout(menuTimer);
            menuTimer = setTimeout(() => document.getElementById('liveMenu').classList.add('hidden-auto'), 5000);
        }
        function updateSpeedLabel() {
            speed = Number(document.getElementById('liveSpeed').value) || 3;
            document.getElementById('liveSpeedLabel').textContent = speed;
            if (autoScrolling) startScrollLoop();
        }
        function startScrollLoop() {
            clearInterval(autoScrollTimer);
            clearTimeout(resumeTimer);
            autoScrollTimer = setInterval(() => {
                const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
                if (maxScroll <= 2) return;
                if (window.scrollY >= maxScroll - 3) {
                    clearInterval(autoScrollTimer);
                    resumeTimer = setTimeout(() => {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        resumeTimer = setTimeout(() => { if (autoScrolling) startScrollLoop(); }, 900);
                    }, 2200);
                    return;
                }
                window.scrollBy(0, speed);
            }, 45);
        }
        function toggleAutoScroll() {
            autoScrolling = !autoScrolling;
            if (autoScrolling) startScrollLoop();
            else { clearInterval(autoScrollTimer); clearTimeout(resumeTimer); }
            scheduleMenuHide();
        }
        function exitPresentation() {
            autoScrolling = false;
            clearInterval(autoScrollTimer);
            clearTimeout(resumeTimer);
            window.close();
        }
        window.addEventListener('beforeunload', () => { autoScrolling = false; clearInterval(autoScrollTimer); });
        const bcLive = new BroadcastChannel('tekken_tournament_channel');
        bcLive.onmessage = event => {
            if (event.data && event.data.type === 'UPDATE_LIVE_PRESENTATION') {
                renderLive(event.data);
            }
        };
        window.updateLiveContent = updateLiveContent;
        window.updateBranding = updateBranding;
        window.onload = () => {
            document.querySelectorAll('.live-menu input[type="checkbox"]').forEach((input, idx) => {
                input.dataset.section = ['podium','knockout','groups','playoffs','thirdPlace'][idx];
            });
            applySectionVisibility();
            scheduleMenuHide();
        };
    <\/script>
</body>
</html>`;

            liveWin.document.open();
            liveWin.document.write(liveHTML);
            liveWin.document.close();
            const sourceContainer = document.getElementById('liveTabContent');
            if (sourceContainer) {
                setTimeout(() => {
                    try {
                        liveWin.__liveKnockoutRounds = (tournament.knockout?.rounds || []).map(round => ({ name: round.name, matches: (round.matches || []).map(match => ({ globalNum: match.globalNum })) }));
                        liveWin.updateLiveContent(sourceContainer.innerHTML);
                        if (typeof liveWin.updateBranding === 'function') liveWin.updateBranding(tournament.branding || {});
                    } catch (e) {}
                }, 250);
            }
        }
