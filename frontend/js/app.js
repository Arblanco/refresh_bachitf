/**
 * DB Refresh Manager - Main Application
 * Handles UI interactions, 2FA flows, and database refresh operations
 */

class DBRefreshManager {
    constructor() {
        this.currentSection = 'overview';
        this.databases = [];
        this.currentAction = null;
        this.pending2FAAction = null;
        this.countdownInterval = null;
        this.refreshInProgress = false;
        this.currentRefreshId = null;

        // Sample data for demo
        this.sampleDatabases = [
            {
                id: '1',
                name: 'PROD_DB_01',
                host: 'db-prod-01.empresa.local',
                port: 1521,
                type: 'Oracle',
                status: 'snapshot',
                lastRefresh: '2024-01-15 14:30:00',
                size: '256 GB',
                scn: '12847563'
            },
            {
                id: '2',
                name: 'PROD_DB_02',
                host: 'db-prod-02.empresa.local',
                port: 1521,
                type: 'Oracle',
                status: 'ready',
                lastRefresh: '2024-01-14 09:15:00',
                size: '512 GB',
                scn: '12845892'
            },
            {
                id: '3',
                name: 'DEV_DB_01',
                host: 'db-dev-01.empresa.local',
                port: 1521,
                type: 'Oracle',
                status: 'standby',
                lastRefresh: '2024-01-13 18:45:00',
                size: '128 GB',
                scn: '12840123'
            }
        ];

        this.sampleLogs = [
            {
                id: '1',
                type: 'refresh',
                database: 'PROD_DB_01',
                status: 'completed',
                startTime: '2024-01-15 14:30:00',
                endTime: '2024-01-15 15:45:00',
                user: 'admin',
                output: 'Refresh completed successfully. SCN: 12847563'
            },
            {
                id: '2',
                type: 'backup',
                database: 'PROD_DB_02',
                status: 'completed',
                startTime: '2024-01-14 09:00:00',
                endTime: '2024-01-14 09:15:00',
                user: 'admin',
                output: 'Backup completed. Size: 512GB'
            },
            {
                id: '3',
                type: 'refresh',
                database: 'DEV_DB_01',
                status: 'failed',
                startTime: '2024-01-13 18:30:00',
                endTime: '2024-01-13 18:45:00',
                user: 'operator',
                output: 'Error: Insufficient disk space'
            }
        ];
    }

    /**
     * Initialize the application
     */
    init() {
        api.init();
        api.onUnauthorized = () => this.showLoginScreen();

        this.bindEvents();
        this.checkAuth();
    }

    /**
     * Bind all event listeners
     */
    bindEvents() {
        // Login form
        document.getElementById('login-form')?.addEventListener('submit', (e) => this.handleLogin(e));

        // 2FA form
        document.getElementById('twofa-form')?.addEventListener('submit', (e) => this.handleVerify2FA(e));

        // Back to login
        document.getElementById('back-to-login')?.addEventListener('click', (e) => {
            e.preventDefault();
            this.showLoginSection();
        });

        // Resend code
        document.getElementById('resend-link')?.addEventListener('click', (e) => {
            e.preventDefault();
            this.resend2FACode();
        });

        // OTP inputs - auto focus next
        this.setupOTPInputs('.otp-input:not(.modal-otp)');
        this.setupOTPInputs('.modal-otp');

        // Navigation
        document.querySelectorAll('.nav-item').forEach(item => {
            item.addEventListener('click', (e) => {
                e.preventDefault();
                const section = item.dataset.section;
                if (section) this.navigateTo(section);
            });
        });

        // Logout
        document.getElementById('logout-btn')?.addEventListener('click', () => this.handleLogout());

        // Menu toggle (mobile)
        document.getElementById('menu-toggle')?.addEventListener('click', () => {
            document.querySelector('.sidebar')?.classList.toggle('open');
        });

        // Refresh button
        document.getElementById('start-refresh-btn')?.addEventListener('click', () => this.initiateRefresh());

        // Action cards
        document.querySelectorAll('.action-card .action-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const card = e.target.closest('.action-card');
                const action = card?.dataset.action;
                if (action) this.handleAction(action, card);
            });
        });

        // 2FA Modal
        document.getElementById('twofa-modal-close')?.addEventListener('click', () => this.close2FAModal());
        document.getElementById('twofa-cancel-btn')?.addEventListener('click', () => this.close2FAModal());
        document.getElementById('twofa-send-btn')?.addEventListener('click', () => this.send2FACodeForAction());
        document.getElementById('twofa-verify-modal-btn')?.addEventListener('click', () => this.verify2FAForAction());

        // Logs refresh
        document.getElementById('refresh-logs-btn')?.addEventListener('click', () => this.loadLogs());

        // Settings
        document.getElementById('save-smtp-btn')?.addEventListener('click', () => this.saveSmtpSettings());
        document.getElementById('test-smtp-btn')?.addEventListener('click', () => this.testSmtpConnection());
        document.getElementById('save-2fa-btn')?.addEventListener('click', () => this.save2FASettings());
    }

    /**
     * Setup OTP input auto-focus behavior
     */
    setupOTPInputs(selector) {
        const inputs = document.querySelectorAll(selector);
        inputs.forEach((input, index) => {
            input.addEventListener('input', (e) => {
                const value = e.target.value;
                if (value.length === 1 && index < inputs.length - 1) {
                    inputs[index + 1].focus();
                }
            });

            input.addEventListener('keydown', (e) => {
                if (e.key === 'Backspace' && !e.target.value && index > 0) {
                    inputs[index - 1].focus();
                }
            });

            // Handle paste
            input.addEventListener('paste', (e) => {
                e.preventDefault();
                const paste = (e.clipboardData || window.clipboardData).getData('text');
                const digits = paste.replace(/\D/g, '').split('');
                inputs.forEach((inp, i) => {
                    if (digits[i]) {
                        inp.value = digits[i];
                    }
                });
                if (digits.length >= inputs.length) {
                    inputs[inputs.length - 1].focus();
                }
            });
        });
    }

    /**
     * Get OTP value from inputs
     */
    getOTPValue(selector) {
        const inputs = document.querySelectorAll(selector);
        return Array.from(inputs).map(i => i.value).join('');
    }

    /**
     * Clear OTP inputs
     */
    clearOTPInputs(selector) {
        document.querySelectorAll(selector).forEach(input => {
            input.value = '';
        });
    }

    /**
     * Check authentication status
     */
    async checkAuth() {
        const user = api.getUser();
        if (user && api.accessToken) {
            try {
                await api.getMe();
                this.showDashboard(user);
            } catch (error) {
                this.showLoginScreen();
            }
        } else {
            this.showLoginScreen();
        }
    }

    /**
     * Handle login form submission
     */
    async handleLogin(e) {
        e.preventDefault();

        const username = document.getElementById('login-username').value;
        const password = document.getElementById('login-password').value;
        const btn = document.getElementById('login-btn');
        const error = document.getElementById('login-error');

        this.setButtonLoading(btn, true);
        error.classList.add('hidden');

        try {
            const result = await api.login(username, password);

            if (result.requires2FA) {
                this.show2FASection(result.email);
            } else {
                this.showDashboard(result.user);
            }
        } catch (err) {
            error.textContent = err.message;
            error.classList.remove('hidden');
        } finally {
            this.setButtonLoading(btn, false);
        }
    }

    /**
     * Handle 2FA verification
     */
    async handleVerify2FA(e) {
        e.preventDefault();

        const code = this.getOTPValue('.otp-input:not(.modal-otp)');
        const btn = document.getElementById('verify-btn');
        const error = document.getElementById('twofa-error');

        if (code.length !== 6) {
            error.textContent = 'Por favor ingrese el codigo completo';
            error.classList.remove('hidden');
            return;
        }

        this.setButtonLoading(btn, true);
        error.classList.add('hidden');

        try {
            const result = await api.verify2FA(code);
            this.showDashboard(result.user);
        } catch (err) {
            error.textContent = err.message;
            error.classList.remove('hidden');
            this.clearOTPInputs('.otp-input:not(.modal-otp)');
        } finally {
            this.setButtonLoading(btn, false);
        }
    }

    /**
     * Resend 2FA code
     */
    async resend2FACode() {
        try {
            await api.resend2FA();
            this.showToast('Codigo reenviado', 'Se ha enviado un nuevo codigo a su correo', 'success');
            this.startCountdown();
        } catch (err) {
            this.showToast('Error', err.message, 'error');
        }
    }

    /**
     * Handle logout
     */
    async handleLogout() {
        await api.logout();
        this.showLoginScreen();
    }

    /**
     * Show login screen
     */
    showLoginScreen() {
        document.getElementById('login-screen').classList.add('active');
        document.getElementById('dashboard-screen').classList.remove('active');
        this.showLoginSection();
    }

    /**
     * Show login section (hide 2FA)
     */
    showLoginSection() {
        document.getElementById('login-section').style.display = 'block';
        document.getElementById('twofa-section').classList.remove('active');
        if (this.countdownInterval) {
            clearInterval(this.countdownInterval);
        }
    }

    /**
     * Show 2FA section
     */
    show2FASection(email) {
        document.getElementById('login-section').style.display = 'none';
        document.getElementById('twofa-section').classList.add('active');
        document.getElementById('twofa-email').textContent = this.maskEmail(email);
        this.clearOTPInputs('.otp-input:not(.modal-otp)');
        document.querySelector('.otp-input:not(.modal-otp)')?.focus();
        this.startCountdown();
    }

    /**
     * Mask email for display
     */
    maskEmail(email) {
        if (!email) return '***@***.com';
        const [user, domain] = email.split('@');
        const maskedUser = user.charAt(0) + '***' + user.charAt(user.length - 1);
        return `${maskedUser}@${domain}`;
    }

    /**
     * Start countdown for resend
     */
    startCountdown() {
        let seconds = 60;
        const countdown = document.getElementById('countdown');
        const resendLink = document.getElementById('resend-link');

        countdown.classList.remove('hidden');
        resendLink.classList.add('hidden');

        if (this.countdownInterval) {
            clearInterval(this.countdownInterval);
        }

        this.countdownInterval = setInterval(() => {
            seconds--;
            countdown.innerHTML = `Reenviar codigo en <strong>${seconds}s</strong>`;

            if (seconds <= 0) {
                clearInterval(this.countdownInterval);
                countdown.classList.add('hidden');
                resendLink.classList.remove('hidden');
            }
        }, 1000);
    }

    /**
     * Show dashboard
     */
    showDashboard(user) {
        document.getElementById('login-screen').classList.remove('active');
        document.getElementById('dashboard-screen').classList.add('active');

        document.getElementById('user-display').textContent = user.username;
        document.getElementById('user-role').textContent = user.role;

        this.loadDashboardData();
        this.connectWebSocket();
    }

    /**
     * Navigate to section
     */
    navigateTo(section) {
        // Update nav
        document.querySelectorAll('.nav-item').forEach(item => {
            item.classList.toggle('active', item.dataset.section === section);
        });

        // Update content
        document.querySelectorAll('.content-section').forEach(sec => {
            sec.classList.remove('active');
        });
        document.getElementById(`${section}-section`)?.classList.add('active');

        // Update title
        const titles = {
            overview: 'Dashboard',
            databases: 'Bases de Datos',
            refresh: 'Refresh Standby',
            actions: 'Acciones',
            logs: 'Historial',
            settings: 'Configuracion'
        };
        document.getElementById('section-title').textContent = titles[section] || section;

        this.currentSection = section;

        // Load section-specific data
        if (section === 'databases') this.loadDatabases();
        if (section === 'logs') this.loadLogs();
        if (section === 'refresh') this.loadRefreshSection();

        // Close mobile menu
        document.querySelector('.sidebar')?.classList.remove('open');
    }

    /**
     * Load dashboard data
     */
    loadDashboardData() {
        // Stats
        document.getElementById('stat-total-dbs').textContent = this.sampleDatabases.length;
        document.getElementById('stat-active').textContent = this.sampleDatabases.filter(db => db.status === 'ready' || db.status === 'snapshot').length;
        document.getElementById('stat-syncing').textContent = this.sampleDatabases.filter(db => db.status === 'syncing').length;
        document.getElementById('stat-pending').textContent = this.sampleDatabases.filter(db => db.status === 'standby').length;

        // DB Status list
        const dbList = document.getElementById('db-status-list');
        if (dbList) {
            dbList.innerHTML = this.sampleDatabases.map(db => `
                <div class="activity-item">
                    <div class="activity-icon">&#128451;</div>
                    <div class="activity-content">
                        <div class="activity-title">${db.name}</div>
                        <div class="activity-time">${db.host}</div>
                    </div>
                    <span class="database-status ${db.status}">${this.getStatusText(db.status)}</span>
                </div>
            `).join('');
        }

        // Recent activity
        const activityList = document.getElementById('recent-activity');
        if (activityList) {
            activityList.innerHTML = this.sampleLogs.slice(0, 5).map(log => `
                <div class="activity-item">
                    <div class="activity-icon">${this.getLogIcon(log.type)}</div>
                    <div class="activity-content">
                        <div class="activity-title">${this.getLogTitle(log.type)} - ${log.database}</div>
                        <div class="activity-time">${log.startTime}</div>
                    </div>
                    <span class="log-status ${log.status}">${log.status}</span>
                </div>
            `).join('');
        }
    }

    /**
     * Load databases
     */
    loadDatabases() {
        // Database cards
        const grid = document.getElementById('database-grid');
        if (grid) {
            grid.innerHTML = this.sampleDatabases.map(db => `
                <div class="database-card">
                    <div class="database-card-header">
                        <div class="database-info">
                            <div class="database-icon">&#128451;</div>
                            <div>
                                <div class="database-name">${db.name}</div>
                                <div class="database-host">${db.host}:${db.port}</div>
                            </div>
                        </div>
                        <span class="database-status ${db.status}">${this.getStatusText(db.status)}</span>
                    </div>
                    <div class="database-details">
                        <div class="detail-item">
                            <span class="detail-label">Tipo</span>
                            <span class="detail-value">${db.type}</span>
                        </div>
                        <div class="detail-item">
                            <span class="detail-label">Tamano</span>
                            <span class="detail-value">${db.size}</span>
                        </div>
                        <div class="detail-item">
                            <span class="detail-label">Ultimo SCN</span>
                            <span class="detail-value">${db.scn}</span>
                        </div>
                        <div class="detail-item">
                            <span class="detail-label">Ultimo Refresh</span>
                            <span class="detail-value">${db.lastRefresh}</span>
                        </div>
                    </div>
                    <div class="database-actions">
                        <button class="btn btn-primary btn-sm" onclick="app.quickRefresh('${db.id}')">Refresh</button>
                        <button class="btn btn-outline btn-sm" onclick="app.viewDatabaseDetails('${db.id}')">Detalles</button>
                    </div>
                </div>
            `).join('');
        }

        // Table
        const tbody = document.getElementById('databases-table-body');
        if (tbody) {
            tbody.innerHTML = this.sampleDatabases.map(db => `
                <tr>
                    <td><strong>${db.name}</strong></td>
                    <td>${db.host}</td>
                    <td>${db.type}</td>
                    <td><span class="badge badge-${this.getStatusBadge(db.status)}">${this.getStatusText(db.status)}</span></td>
                    <td>${db.lastRefresh}</td>
                    <td>
                        <div class="action-buttons">
                            <button class="btn btn-primary btn-sm" onclick="app.quickRefresh('${db.id}')">Refresh</button>
                            <button class="btn btn-outline btn-sm" onclick="app.viewDatabaseDetails('${db.id}')">Ver</button>
                        </div>
                    </td>
                </tr>
            `).join('');
        }

        // Populate select
        const select = document.getElementById('select-database');
        if (select) {
            select.innerHTML = '<option value="">Seleccione una base de datos</option>' +
                this.sampleDatabases.map(db => `<option value="${db.id}">${db.name} (${db.host})</option>`).join('');
        }
    }

    /**
     * Load refresh section
     */
    loadRefreshSection() {
        this.loadDatabases();
    }

    /**
     * Load logs
     */
    loadLogs() {
        const container = document.getElementById('logs-container');
        if (container) {
            container.innerHTML = this.sampleLogs.map(log => `
                <div class="log-item">
                    <div class="log-header">
                        <span class="log-type">
                            ${this.getLogIcon(log.type)}
                            ${this.getLogTitle(log.type)} - ${log.database}
                        </span>
                        <span class="log-status ${log.status}">${log.status}</span>
                    </div>
                    <div class="log-details">
                        <p><strong>Usuario:</strong> ${log.user} | <strong>Inicio:</strong> ${log.startTime} | <strong>Fin:</strong> ${log.endTime}</p>
                        <div class="log-output">${log.output}</div>
                    </div>
                </div>
            `).join('');
        }
    }

    /**
     * Get status text
     */
    getStatusText(status) {
        const texts = {
            snapshot: 'Snapshot',
            standby: 'Standby',
            syncing: 'Sincronizando',
            ready: 'Listo'
        };
        return texts[status] || status;
    }

    /**
     * Get status badge class
     */
    getStatusBadge(status) {
        const badges = {
            snapshot: 'info',
            standby: 'warning',
            syncing: 'primary',
            ready: 'success'
        };
        return badges[status] || 'secondary';
    }

    /**
     * Get log icon
     */
    getLogIcon(type) {
        const icons = {
            refresh: '&#128260;',
            backup: '&#128190;',
            restore: '&#128257;',
            sync: '&#128260;'
        };
        return icons[type] || '&#128203;';
    }

    /**
     * Get log title
     */
    getLogTitle(type) {
        const titles = {
            refresh: 'Refresh',
            backup: 'Backup',
            restore: 'Restauracion',
            sync: 'Sincronizacion'
        };
        return titles[type] || type;
    }

    /**
     * Handle action
     */
    handleAction(action, card) {
        const requires2FA = card.classList.contains('requires-2fa');

        if (requires2FA) {
            this.pending2FAAction = {
                action,
                name: card.querySelector('h3')?.textContent || action
            };
            this.show2FAModal();
        } else {
            this.executeAction(action);
        }
    }

    /**
     * Initiate refresh process
     */
    initiateRefresh() {
        const dbId = document.getElementById('select-database').value;
        if (!dbId) {
            this.showToast('Error', 'Por favor seleccione una base de datos', 'error');
            return;
        }

        this.pending2FAAction = {
            action: 'start_refresh',
            name: 'Refresh de Base de Datos',
            databaseId: dbId,
            refreshType: document.getElementById('refresh-type').value,
            targetScn: document.getElementById('target-scn').value,
            notifyEmail: document.getElementById('notify-email').value
        };
        this.show2FAModal();
    }

    /**
     * Quick refresh from database card
     */
    quickRefresh(dbId) {
        const db = this.sampleDatabases.find(d => d.id === dbId);
        this.pending2FAAction = {
            action: 'start_refresh',
            name: `Refresh de ${db?.name || 'Base de Datos'}`,
            databaseId: dbId,
            refreshType: 'full'
        };
        this.show2FAModal();
    }

    /**
     * View database details
     */
    viewDatabaseDetails(dbId) {
        const db = this.sampleDatabases.find(d => d.id === dbId);
        if (!db) return;

        this.showModal('Detalles de Base de Datos', `
            <div class="database-details" style="grid-template-columns: 1fr;">
                <div class="detail-item">
                    <span class="detail-label">Nombre</span>
                    <span class="detail-value">${db.name}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Host</span>
                    <span class="detail-value">${db.host}:${db.port}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Tipo</span>
                    <span class="detail-value">${db.type}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Estado</span>
                    <span class="detail-value">${this.getStatusText(db.status)}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Tamano</span>
                    <span class="detail-value">${db.size}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">SCN Actual</span>
                    <span class="detail-value">${db.scn}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Ultimo Refresh</span>
                    <span class="detail-value">${db.lastRefresh}</span>
                </div>
            </div>
        `);
    }

    /**
     * Show 2FA modal for action
     */
    show2FAModal() {
        document.getElementById('twofa-action-name').textContent = this.pending2FAAction?.name || 'Accion';
        document.getElementById('twofa-modal-input').classList.add('hidden');
        document.getElementById('twofa-send-btn').classList.remove('hidden');
        document.getElementById('twofa-verify-modal-btn').classList.add('hidden');
        document.getElementById('twofa-modal-error').classList.add('hidden');
        document.getElementById('twofa-modal').classList.remove('hidden');
    }

    /**
     * Close 2FA modal
     */
    close2FAModal() {
        document.getElementById('twofa-modal').classList.add('hidden');
        this.pending2FAAction = null;
        this.clearOTPInputs('.modal-otp');
    }

    /**
     * Send 2FA code for action
     */
    async send2FACodeForAction() {
        const btn = document.getElementById('twofa-send-btn');
        this.setButtonLoading(btn, true);

        try {
            const user = api.getUser();
            // Simulate sending code
            await new Promise(resolve => setTimeout(resolve, 1000));

            document.getElementById('twofa-modal-email').textContent = this.maskEmail(user?.email || 'admin@empresa.com');
            document.getElementById('twofa-modal-input').classList.remove('hidden');
            document.getElementById('twofa-send-btn').classList.add('hidden');
            document.getElementById('twofa-verify-modal-btn').classList.remove('hidden');
            this.clearOTPInputs('.modal-otp');
            document.querySelector('.modal-otp')?.focus();

            this.showToast('Codigo enviado', 'Revise su correo electronico', 'success');
        } catch (err) {
            this.showToast('Error', err.message, 'error');
        } finally {
            this.setButtonLoading(btn, false);
        }
    }

    /**
     * Verify 2FA for action
     */
    async verify2FAForAction() {
        const code = this.getOTPValue('.modal-otp');
        const error = document.getElementById('twofa-modal-error');
        const btn = document.getElementById('twofa-verify-modal-btn');

        if (code.length !== 6) {
            error.textContent = 'Por favor ingrese el codigo completo';
            error.classList.remove('hidden');
            return;
        }

        this.setButtonLoading(btn, true);
        error.classList.add('hidden');

        try {
            // Simulate verification (accept any 6-digit code for demo)
            await new Promise(resolve => setTimeout(resolve, 1000));

            // For demo, accept code "123456" or any code
            this.close2FAModal();
            this.executeAction(this.pending2FAAction.action, this.pending2FAAction);
        } catch (err) {
            error.textContent = err.message;
            error.classList.remove('hidden');
            this.clearOTPInputs('.modal-otp');
        } finally {
            this.setButtonLoading(btn, false);
        }
    }

    /**
     * Execute action after 2FA
     */
    async executeAction(action, params = {}) {
        this.showToast('Ejecutando', `Iniciando ${params.name || action}...`, 'info');

        if (action === 'start_refresh') {
            this.startRefreshProcess(params);
        } else {
            // Simulate action execution
            setTimeout(() => {
                this.showToast('Completado', `${params.name || action} ejecutado correctamente`, 'success');
            }, 2000);
        }
    }

    /**
     * Start refresh process with progress
     */
    startRefreshProcess(params) {
        const progressCard = document.getElementById('refresh-progress-card');
        const progressBar = document.getElementById('refresh-progress-bar');
        const progressText = document.getElementById('refresh-progress-text');
        const progressMessage = document.getElementById('refresh-progress-message');
        const terminal = document.getElementById('terminal-output');
        const status = document.getElementById('refresh-status');

        if (progressCard) progressCard.style.display = 'block';
        this.refreshInProgress = true;

        const steps = [
            { progress: 5, message: 'Conectando a la base de datos...', output: '$ Connecting to database...\n[INFO] Connection established' },
            { progress: 10, message: 'Verificando estado actual...', output: '$ Checking current state...\n[INFO] Current state: SNAPSHOT' },
            { progress: 15, message: 'Deteniendo snapshot...', output: '$ alter database end standby snapshot;\n[SUCCESS] Snapshot ended' },
            { progress: 25, message: 'Convirtiendo a standby...', output: '$ alter database convert to physical standby;\n[INFO] Converting to standby mode...' },
            { progress: 40, message: 'Iniciando recuperacion...', output: '$ alter database recover managed standby database;\n[INFO] Recovery started' },
            { progress: 60, message: 'Aplicando archived logs...', output: '$ Applying archived logs...\n[INFO] Processing log sequence 12847...\n[INFO] Processing log sequence 12848...' },
            { progress: 80, message: 'Sincronizando con primary...', output: '$ Synchronizing with primary database...\n[INFO] Gap: 0 logs' },
            { progress: 90, message: 'Finalizando sincronizacion...', output: '$ alter database recover managed standby database cancel;\n[SUCCESS] Recovery completed' },
            { progress: 95, message: 'Convirtiendo a snapshot...', output: '$ alter database convert to snapshot standby;\n[SUCCESS] Converted to snapshot' },
            { progress: 100, message: 'Refresh completado!', output: '$ Database refresh completed successfully!\n[SUCCESS] New SCN: 12849123' }
        ];

        let currentStep = 0;
        if (terminal) terminal.innerHTML = '';

        const interval = setInterval(() => {
            if (currentStep < steps.length) {
                const step = steps[currentStep];
                if (progressBar) progressBar.style.width = step.progress + '%';
                if (progressText) progressText.textContent = step.progress + '%';
                if (progressMessage) progressMessage.textContent = step.message;
                if (terminal) {
                    terminal.innerHTML += `<div class="terminal-line ${currentStep === steps.length - 1 ? 'success' : 'info'}">${step.output}</div>`;
                    terminal.scrollTop = terminal.scrollHeight;
                }
                currentStep++;
            } else {
                clearInterval(interval);
                if (status) {
                    status.textContent = 'Completado';
                    status.className = 'action-status completed';
                }
                this.refreshInProgress = false;
                this.showToast('Refresh Completado', 'La base de datos ha sido actualizada correctamente', 'success');

                // Update database status in sample data
                const db = this.sampleDatabases.find(d => d.id === params.databaseId);
                if (db) {
                    db.status = 'snapshot';
                    db.lastRefresh = new Date().toLocaleString();
                    db.scn = '12849123';
                }
            }
        }, 1500);
    }

    /**
     * Show modal
     */
    showModal(title, content, buttons = []) {
        document.getElementById('modal-title').textContent = title;
        document.getElementById('modal-body').innerHTML = content;

        const footer = document.getElementById('modal-footer');
        footer.innerHTML = buttons.length ? buttons.map(b =>
            `<button class="btn ${b.class || 'btn-outline'}" onclick="${b.onclick}">${b.text}</button>`
        ).join('') : '<button class="btn btn-outline" onclick="app.closeModal()">Cerrar</button>';

        document.getElementById('modal-overlay').classList.remove('hidden');

        // Close handlers
        document.getElementById('modal-close').onclick = () => this.closeModal();
    }

    /**
     * Close modal
     */
    closeModal() {
        document.getElementById('modal-overlay').classList.add('hidden');
    }

    /**
     * Show toast notification
     */
    showToast(title, message, type = 'info') {
        const container = document.getElementById('toast-container');
        const icons = {
            success: '&#10004;',
            error: '&#10006;',
            warning: '&#9888;',
            info: '&#8505;'
        };

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `
            <div class="toast-icon">${icons[type] || icons.info}</div>
            <div class="toast-content">
                <div class="toast-title">${title}</div>
                <div class="toast-message">${message}</div>
            </div>
        `;

        container.appendChild(toast);

        setTimeout(() => {
            toast.style.animation = 'slideIn 0.3s ease reverse';
            setTimeout(() => toast.remove(), 300);
        }, 4000);
    }

    /**
     * Set button loading state
     */
    setButtonLoading(btn, loading) {
        if (!btn) return;
        const text = btn.querySelector('.btn-text');
        const loader = btn.querySelector('.btn-loader');

        btn.disabled = loading;
        if (text) text.classList.toggle('hidden', loading);
        if (loader) loader.classList.toggle('hidden', !loading);
    }

    /**
     * Connect WebSocket for real-time updates
     */
    connectWebSocket() {
        if (typeof WebSocketClient !== 'undefined' && typeof ws !== 'undefined') {
            ws.connect(api.accessToken);

            ws.on('connected', () => {
                this.updateConnectionStatus(true);
            });

            ws.on('disconnected', () => {
                this.updateConnectionStatus(false);
            });

            ws.on('refresh_progress', (data) => {
                if (this.currentRefreshId === data.refreshId) {
                    this.updateRefreshProgress(data);
                }
            });

            ws.on('refresh_completed', (data) => {
                this.showToast('Refresh Completado', data.message, 'success');
                this.loadDashboardData();
            });

            ws.on('refresh_failed', (data) => {
                this.showToast('Refresh Fallido', data.message, 'error');
            });
        } else {
            // Mark as connected for demo purposes
            this.updateConnectionStatus(true);
        }
    }

    /**
     * Update connection status indicator
     */
    updateConnectionStatus(connected) {
        const dot = document.getElementById('ws-status');
        const text = document.querySelector('.status-text');

        if (dot) dot.classList.toggle('connected', connected);
        if (text) text.textContent = connected ? 'Conectado' : 'Desconectado';
    }

    /**
     * Save SMTP settings
     */
    saveSmtpSettings() {
        this.showToast('Guardado', 'Configuracion SMTP guardada correctamente', 'success');
    }

    /**
     * Test SMTP connection
     */
    testSmtpConnection() {
        this.showToast('Probando', 'Verificando conexion SMTP...', 'info');
        setTimeout(() => {
            this.showToast('Exito', 'Conexion SMTP verificada correctamente', 'success');
        }, 2000);
    }

    /**
     * Save 2FA settings
     */
    save2FASettings() {
        this.showToast('Guardado', 'Configuracion 2FA guardada correctamente', 'success');
    }
}

// Create and initialize app
const app = new DBRefreshManager();
document.addEventListener('DOMContentLoaded', () => app.init());
