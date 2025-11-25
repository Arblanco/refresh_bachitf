/**
 * Beverage Dashboard Application
 * Main application logic
 */

class BeverageDashboard {
    constructor() {
        this.currentSection = 'overview';
        this.beveragesPage = 1;
        this.beveragesLimit = 10;
        this.activities = [];
        this.init();
    }

    /**
     * Initialize the application
     */
    async init() {
        // Initialize API client
        api.init();
        api.onUnauthorized = () => this.handleUnauthorized();

        // Check if user is logged in
        const user = api.getUser();
        if (user && api.accessToken) {
            await this.showDashboard();
        } else {
            this.showLogin();
        }

        // Setup event listeners
        this.setupEventListeners();
    }

    /**
     * Setup all event listeners
     */
    setupEventListeners() {
        // Login form
        document.getElementById('login-form').addEventListener('submit', (e) => this.handleLogin(e));

        // Logout button
        document.getElementById('logout-btn').addEventListener('click', () => this.handleLogout());

        // Navigation
        document.querySelectorAll('.nav-item').forEach(item => {
            item.addEventListener('click', (e) => this.handleNavigation(e));
        });

        // Mobile menu toggle
        document.getElementById('menu-toggle').addEventListener('click', () => {
            document.querySelector('.sidebar').classList.toggle('open');
        });

        // Add beverage button
        document.getElementById('add-beverage-btn').addEventListener('click', () => this.showAddBeverageModal());

        // Search and filters
        document.getElementById('search-beverages').addEventListener('input',
            this.debounce(() => this.loadBeverages(), 300));
        document.getElementById('filter-type').addEventListener('change', () => this.loadBeverages());
        document.getElementById('filter-brand').addEventListener('change', () => this.loadBeverages());

        // Action buttons
        document.querySelectorAll('.action-btn').forEach(btn => {
            btn.addEventListener('click', (e) => this.handleActionClick(e));
        });

        // Refresh logs button
        document.getElementById('refresh-logs-btn').addEventListener('click', () => this.loadActionLogs());

        // Modal close
        document.getElementById('modal-close').addEventListener('click', () => this.closeModal());
        document.getElementById('modal-overlay').addEventListener('click', (e) => {
            if (e.target.id === 'modal-overlay') this.closeModal();
        });

        // WebSocket events
        this.setupWebSocketListeners();
    }

    /**
     * Setup WebSocket event listeners
     */
    setupWebSocketListeners() {
        wsClient.onConnectionChange = (connected) => {
            const statusDot = document.getElementById('ws-status');
            const statusText = document.querySelector('.status-text');

            if (connected) {
                statusDot.classList.add('connected');
                statusText.textContent = 'Conectado';
            } else {
                statusDot.classList.remove('connected');
                statusText.textContent = 'Desconectado';
            }
        };

        // Listen for beverage updates
        wsClient.on('beverage_created', (data) => {
            this.addActivity('Nuevo refresco', `Se agregó "${data.name}"`, 'success');
            if (this.currentSection === 'beverages') this.loadBeverages();
            if (this.currentSection === 'overview') this.loadStats();
        });

        wsClient.on('beverage_updated', (data) => {
            this.addActivity('Refresco actualizado', `Se actualizó "${data.name}"`, 'info');
            if (this.currentSection === 'beverages') this.loadBeverages();
        });

        wsClient.on('beverage_deleted', (data) => {
            this.addActivity('Refresco eliminado', `Se eliminó "${data.name}"`, 'warning');
            if (this.currentSection === 'beverages') this.loadBeverages();
            if (this.currentSection === 'overview') this.loadStats();
        });

        wsClient.on('stock_updated', (data) => {
            this.addActivity('Stock actualizado',
                `Stock cambiado de ${data.previousStock} a ${data.newStock}`, 'info');
            if (this.currentSection === 'overview') this.loadStats();
        });

        // Listen for action progress
        wsClient.on('action_started', (data) => {
            this.showActionProgress(data.actionId, 0, 'Iniciando acción...');
        });

        wsClient.on('action_progress', (data) => {
            this.showActionProgress(data.actionId, data.progress, data.message);
        });

        wsClient.on('action_completed', (data) => {
            this.showActionProgress(data.actionId, 100, 'Acción completada');
            this.toast('Acción completada', 'La operación se realizó correctamente', 'success');
            this.addActivity('Acción completada', `${data.actionType}`, 'success');
            setTimeout(() => this.hideActionProgress(), 2000);
        });

        wsClient.on('action_failed', (data) => {
            this.hideActionProgress();
            this.toast('Acción fallida', data.error || 'La operación falló', 'error');
            this.addActivity('Acción fallida', data.error || 'Error desconocido', 'error');
        });
    }

    /**
     * Handle login form submission
     */
    async handleLogin(e) {
        e.preventDefault();

        const username = document.getElementById('login-username').value;
        const password = document.getElementById('login-password').value;
        const errorDiv = document.getElementById('login-error');
        const submitBtn = e.target.querySelector('button[type="submit"]');
        const btnText = submitBtn.querySelector('.btn-text');
        const btnLoader = submitBtn.querySelector('.btn-loader');

        // Show loading state
        submitBtn.disabled = true;
        btnText.textContent = 'Iniciando sesión...';
        btnLoader.classList.remove('hidden');
        errorDiv.classList.add('hidden');

        try {
            await api.login(username, password);
            await this.showDashboard();
        } catch (error) {
            errorDiv.textContent = error.message;
            errorDiv.classList.remove('hidden');
        } finally {
            submitBtn.disabled = false;
            btnText.textContent = 'Iniciar Sesión';
            btnLoader.classList.add('hidden');
        }
    }

    /**
     * Handle logout
     */
    async handleLogout() {
        await api.logout();
        wsClient.disconnect();
        this.showLogin();
    }

    /**
     * Handle unauthorized access
     */
    handleUnauthorized() {
        this.toast('Sesión expirada', 'Por favor inicia sesión nuevamente', 'warning');
        this.showLogin();
    }

    /**
     * Show login screen
     */
    showLogin() {
        document.getElementById('login-screen').classList.add('active');
        document.getElementById('dashboard-screen').classList.remove('active');
        document.getElementById('login-form').reset();
        document.getElementById('login-error').classList.add('hidden');
    }

    /**
     * Show dashboard screen
     */
    async showDashboard() {
        const user = api.getUser();

        if (!user) {
            this.showLogin();
            return;
        }

        document.getElementById('login-screen').classList.remove('active');
        document.getElementById('dashboard-screen').classList.add('active');

        // Update user info
        document.getElementById('user-display').textContent = user.username;
        document.getElementById('user-role').textContent = user.role;

        // Connect WebSocket
        wsClient.connect(api.accessToken);

        // Load initial data
        await this.loadSection(this.currentSection);
        await this.loadFilters();
    }

    /**
     * Handle navigation
     */
    handleNavigation(e) {
        e.preventDefault();
        const section = e.currentTarget.dataset.section;

        // Update active nav item
        document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
        e.currentTarget.classList.add('active');

        // Update section title
        const titles = {
            overview: 'Resumen',
            beverages: 'Refrescos',
            actions: 'Acciones del Sistema',
            logs: 'Historial de Acciones'
        };
        document.getElementById('section-title').textContent = titles[section] || section;

        // Show section
        this.loadSection(section);

        // Close mobile sidebar
        document.querySelector('.sidebar').classList.remove('open');
    }

    /**
     * Load section content
     */
    async loadSection(section) {
        this.currentSection = section;

        // Hide all sections
        document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));

        // Show current section
        document.getElementById(`${section}-section`).classList.add('active');

        // Load section data
        switch (section) {
            case 'overview':
                await this.loadStats();
                break;
            case 'beverages':
                await this.loadBeverages();
                break;
            case 'logs':
                await this.loadActionLogs();
                break;
        }
    }

    /**
     * Load statistics for overview
     */
    async loadStats() {
        try {
            const data = await api.getBeverageStats();

            document.getElementById('stat-total-products').textContent = data.stats.totalProducts || 0;
            document.getElementById('stat-total-stock').textContent = data.stats.totalStock || 0;
            document.getElementById('stat-inventory-value').textContent =
                `$${(data.stats.inventoryValue || 0).toLocaleString()}`;
            document.getElementById('stat-low-stock').textContent = data.stats.lowStockCount || 0;

            // Update distribution chart
            this.updateDistributionChart(data.byType);
        } catch (error) {
            console.error('Failed to load stats:', error);
            this.toast('Error', 'No se pudieron cargar las estadísticas', 'error');
        }
    }

    /**
     * Update type distribution chart
     */
    updateDistributionChart(byType) {
        const container = document.getElementById('type-distribution');
        const total = byType.reduce((sum, item) => sum + item.count, 0);

        const colors = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'];

        container.innerHTML = byType.map((item, index) => {
            const percentage = total > 0 ? Math.round((item.count / total) * 100) : 0;
            return `
                <div class="distribution-item">
                    <span class="distribution-label">${item.type}</span>
                    <div class="distribution-bar">
                        <div class="distribution-fill" style="width: ${percentage}%; background: ${colors[index % colors.length]}"></div>
                    </div>
                    <span class="distribution-value">${item.count}</span>
                </div>
            `;
        }).join('');
    }

    /**
     * Load filters (types and brands)
     */
    async loadFilters() {
        try {
            const [types, brands] = await Promise.all([
                api.getBeverageTypes(),
                api.getBeverageBrands()
            ]);

            const typeSelect = document.getElementById('filter-type');
            typeSelect.innerHTML = '<option value="">Todos los tipos</option>' +
                types.map(t => `<option value="${t}">${t}</option>`).join('');

            const brandSelect = document.getElementById('filter-brand');
            brandSelect.innerHTML = '<option value="">Todas las marcas</option>' +
                brands.map(b => `<option value="${b}">${b}</option>`).join('');
        } catch (error) {
            console.error('Failed to load filters:', error);
        }
    }

    /**
     * Load beverages table
     */
    async loadBeverages() {
        try {
            const params = {
                page: this.beveragesPage,
                limit: this.beveragesLimit
            };

            const search = document.getElementById('search-beverages').value;
            const type = document.getElementById('filter-type').value;
            const brand = document.getElementById('filter-brand').value;

            if (search) params.search = search;
            if (type) params.type = type;
            if (brand) params.brand = brand;

            const data = await api.getBeverages(params);

            this.renderBeveragesTable(data.beverages);
            this.renderPagination(data.pagination);
        } catch (error) {
            console.error('Failed to load beverages:', error);
            this.toast('Error', 'No se pudieron cargar los refrescos', 'error');
        }
    }

    /**
     * Render beverages table
     */
    renderBeveragesTable(beverages) {
        const tbody = document.getElementById('beverages-table-body');
        const user = api.getUser();
        const isAdmin = user?.role === 'admin';

        if (beverages.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" style="text-align: center; padding: 40px;">
                        No se encontraron refrescos
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = beverages.map(b => {
            const stockClass = b.stock < 10 ? 'badge-danger' : b.stock < 30 ? 'badge-warning' : 'badge-success';
            const statusBadge = b.is_active ?
                '<span class="badge badge-success">Activo</span>' :
                '<span class="badge badge-danger">Inactivo</span>';

            return `
                <tr data-id="${b.id}">
                    <td>${b.name}</td>
                    <td>${b.brand}</td>
                    <td><span class="badge badge-info">${b.type}</span></td>
                    <td>$${b.price.toFixed(2)}</td>
                    <td><span class="badge ${stockClass}">${b.stock}</span></td>
                    <td>${statusBadge}</td>
                    <td class="action-buttons">
                        ${isAdmin ? `
                            <button class="btn btn-sm btn-outline" onclick="app.showEditBeverageModal('${b.id}')">Editar</button>
                            <button class="btn btn-sm btn-danger" onclick="app.deleteBeverage('${b.id}')">Eliminar</button>
                        ` : `
                            <button class="btn btn-sm btn-outline" onclick="app.showStockModal('${b.id}')">Stock</button>
                        `}
                    </td>
                </tr>
            `;
        }).join('');
    }

    /**
     * Render pagination
     */
    renderPagination(pagination) {
        const container = document.getElementById('beverages-pagination');
        const { page, pages } = pagination;

        if (pages <= 1) {
            container.innerHTML = '';
            return;
        }

        let html = `
            <button ${page === 1 ? 'disabled' : ''} onclick="app.goToPage(${page - 1})">Anterior</button>
        `;

        for (let i = 1; i <= pages; i++) {
            if (i === page) {
                html += `<button class="active">${i}</button>`;
            } else if (i === 1 || i === pages || (i >= page - 2 && i <= page + 2)) {
                html += `<button onclick="app.goToPage(${i})">${i}</button>`;
            } else if (i === page - 3 || i === page + 3) {
                html += `<span style="padding: 0 10px;">...</span>`;
            }
        }

        html += `
            <button ${page === pages ? 'disabled' : ''} onclick="app.goToPage(${page + 1})">Siguiente</button>
        `;

        container.innerHTML = html;
    }

    /**
     * Go to specific page
     */
    goToPage(page) {
        this.beveragesPage = page;
        this.loadBeverages();
    }

    /**
     * Show add beverage modal
     */
    showAddBeverageModal() {
        this.showModal('Agregar Refresco', `
            <form id="beverage-form">
                <div class="form-group">
                    <label>Nombre</label>
                    <input type="text" name="name" required>
                </div>
                <div class="form-group">
                    <label>Marca</label>
                    <input type="text" name="brand" required>
                </div>
                <div class="form-group">
                    <label>Tipo</label>
                    <select name="type" required>
                        <option value="soda">Soda</option>
                        <option value="energy">Energética</option>
                        <option value="water">Agua</option>
                        <option value="juice">Jugo</option>
                        <option value="tea">Té</option>
                        <option value="other">Otro</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Precio</label>
                    <input type="number" name="price" step="0.01" min="0" required>
                </div>
                <div class="form-group">
                    <label>Stock</label>
                    <input type="number" name="stock" min="0" value="0">
                </div>
                <div class="form-group">
                    <label>Descripción</label>
                    <textarea name="description" rows="3"></textarea>
                </div>
            </form>
        `, [
            { text: 'Cancelar', class: 'btn-outline', action: () => this.closeModal() },
            { text: 'Guardar', class: 'btn-primary', action: () => this.saveBeverage() }
        ]);
    }

    /**
     * Show edit beverage modal
     */
    async showEditBeverageModal(id) {
        try {
            const beverage = await api.getBeverage(id);

            this.showModal('Editar Refresco', `
                <form id="beverage-form" data-id="${id}">
                    <div class="form-group">
                        <label>Nombre</label>
                        <input type="text" name="name" value="${beverage.name}" required>
                    </div>
                    <div class="form-group">
                        <label>Marca</label>
                        <input type="text" name="brand" value="${beverage.brand}" required>
                    </div>
                    <div class="form-group">
                        <label>Tipo</label>
                        <select name="type" required>
                            <option value="soda" ${beverage.type === 'soda' ? 'selected' : ''}>Soda</option>
                            <option value="energy" ${beverage.type === 'energy' ? 'selected' : ''}>Energética</option>
                            <option value="water" ${beverage.type === 'water' ? 'selected' : ''}>Agua</option>
                            <option value="juice" ${beverage.type === 'juice' ? 'selected' : ''}>Jugo</option>
                            <option value="tea" ${beverage.type === 'tea' ? 'selected' : ''}>Té</option>
                            <option value="other" ${beverage.type === 'other' ? 'selected' : ''}>Otro</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Precio</label>
                        <input type="number" name="price" step="0.01" min="0" value="${beverage.price}" required>
                    </div>
                    <div class="form-group">
                        <label>Stock</label>
                        <input type="number" name="stock" min="0" value="${beverage.stock}">
                    </div>
                    <div class="form-group">
                        <label>Descripción</label>
                        <textarea name="description" rows="3">${beverage.description || ''}</textarea>
                    </div>
                    <div class="form-group">
                        <label>
                            <input type="checkbox" name="is_active" ${beverage.is_active ? 'checked' : ''}> Activo
                        </label>
                    </div>
                </form>
            `, [
                { text: 'Cancelar', class: 'btn-outline', action: () => this.closeModal() },
                { text: 'Guardar', class: 'btn-primary', action: () => this.saveBeverage(id) }
            ]);
        } catch (error) {
            this.toast('Error', 'No se pudo cargar el refresco', 'error');
        }
    }

    /**
     * Save beverage (create or update)
     */
    async saveBeverage(id = null) {
        const form = document.getElementById('beverage-form');
        const formData = new FormData(form);

        const data = {
            name: formData.get('name'),
            brand: formData.get('brand'),
            type: formData.get('type'),
            price: parseFloat(formData.get('price')),
            stock: parseInt(formData.get('stock')) || 0,
            description: formData.get('description') || null
        };

        if (id) {
            data.is_active = form.querySelector('[name="is_active"]').checked ? 1 : 0;
        }

        try {
            if (id) {
                await api.updateBeverage(id, data);
                this.toast('Actualizado', 'Refresco actualizado correctamente', 'success');
            } else {
                await api.createBeverage(data);
                this.toast('Creado', 'Refresco creado correctamente', 'success');
            }
            this.closeModal();
            this.loadBeverages();
            this.loadFilters();
        } catch (error) {
            this.toast('Error', error.message, 'error');
        }
    }

    /**
     * Delete beverage
     */
    async deleteBeverage(id) {
        if (!confirm('¿Estás seguro de eliminar este refresco?')) return;

        try {
            await api.deleteBeverage(id);
            this.toast('Eliminado', 'Refresco eliminado correctamente', 'success');
            this.loadBeverages();
        } catch (error) {
            this.toast('Error', error.message, 'error');
        }
    }

    /**
     * Show stock update modal
     */
    showStockModal(id) {
        this.showModal('Actualizar Stock', `
            <form id="stock-form" data-id="${id}">
                <div class="form-group">
                    <label>Cantidad</label>
                    <input type="number" name="quantity" min="1" value="1" required>
                </div>
                <div class="form-group">
                    <label>Operación</label>
                    <select name="operation" required>
                        <option value="add">Agregar</option>
                        <option value="subtract">Restar</option>
                        <option value="set">Establecer</option>
                    </select>
                </div>
            </form>
        `, [
            { text: 'Cancelar', class: 'btn-outline', action: () => this.closeModal() },
            { text: 'Actualizar', class: 'btn-primary', action: () => this.updateStock(id) }
        ]);
    }

    /**
     * Update stock
     */
    async updateStock(id) {
        const form = document.getElementById('stock-form');
        const quantity = parseInt(form.querySelector('[name="quantity"]').value);
        const operation = form.querySelector('[name="operation"]').value;

        try {
            await api.updateStock(id, quantity, operation);
            this.toast('Actualizado', 'Stock actualizado correctamente', 'success');
            this.closeModal();
            this.loadBeverages();
        } catch (error) {
            this.toast('Error', error.message, 'error');
        }
    }

    /**
     * Handle action button click
     */
    async handleActionClick(e) {
        const actionCard = e.target.closest('.action-card');
        const actionType = actionCard.dataset.action;
        const btn = e.target;

        // Disable button
        btn.disabled = true;
        btn.textContent = 'Obteniendo token...';

        try {
            // Get action token
            const tokenData = await api.getActionToken(actionType);

            btn.textContent = 'Ejecutando...';

            // Execute action
            const result = await api.executeAction(tokenData.actionToken);

            this.toast('Acción completada', 'La operación se realizó correctamente', 'success');
            this.addActivity('Acción ejecutada', actionType, 'success');

            // Refresh logs if on that section
            if (this.currentSection === 'logs') {
                this.loadActionLogs();
            }

        } catch (error) {
            this.toast('Error', error.message, 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Ejecutar';
        }
    }

    /**
     * Show action progress
     */
    showActionProgress(actionId, progress, message) {
        const card = document.getElementById('action-progress-card');
        card.style.display = 'block';

        document.getElementById('action-progress-bar').style.width = `${progress}%`;
        document.getElementById('action-progress-text').textContent = `${progress}%`;
        document.getElementById('action-progress-message').textContent = message;

        const statusText = progress >= 100 ? 'Completado' : 'En progreso';
        document.getElementById('current-action-status').textContent = statusText;
    }

    /**
     * Hide action progress
     */
    hideActionProgress() {
        document.getElementById('action-progress-card').style.display = 'none';
    }

    /**
     * Load action logs
     */
    async loadActionLogs() {
        try {
            const logs = await api.getActionLogs({ limit: 50 });

            const container = document.getElementById('logs-container');

            if (logs.length === 0) {
                container.innerHTML = '<p style="text-align: center; padding: 40px; color: var(--text-muted);">No hay acciones registradas</p>';
                return;
            }

            container.innerHTML = logs.map(log => {
                const statusClass = log.status === 'completed' ? 'completed' :
                                   log.status === 'failed' ? 'failed' : 'running';

                return `
                    <div class="log-item">
                        <div class="log-header">
                            <span class="log-type">${log.action_type}</span>
                            <span class="log-status ${statusClass}">${log.status}</span>
                        </div>
                        <div class="log-details">
                            <p>Iniciado: ${new Date(log.started_at).toLocaleString()}</p>
                            ${log.completed_at ? `<p>Completado: ${new Date(log.completed_at).toLocaleString()}</p>` : ''}
                            ${log.error ? `<p style="color: var(--danger);">Error: ${log.error}</p>` : ''}
                        </div>
                    </div>
                `;
            }).join('');
        } catch (error) {
            console.error('Failed to load logs:', error);
        }
    }

    /**
     * Add activity to recent list
     */
    addActivity(title, message, type = 'info') {
        const icons = {
            success: '✅',
            error: '❌',
            warning: '⚠️',
            info: 'ℹ️'
        };

        this.activities.unshift({
            title,
            message,
            type,
            icon: icons[type] || icons.info,
            time: new Date()
        });

        // Keep only last 10
        this.activities = this.activities.slice(0, 10);

        // Update UI if on overview
        if (this.currentSection === 'overview') {
            this.renderActivities();
        }
    }

    /**
     * Render activities list
     */
    renderActivities() {
        const container = document.getElementById('recent-activity');

        if (this.activities.length === 0) {
            container.innerHTML = '<p style="text-align: center; padding: 20px; color: var(--text-muted);">Sin actividad reciente</p>';
            return;
        }

        container.innerHTML = this.activities.map(activity => `
            <div class="activity-item">
                <span class="activity-icon">${activity.icon}</span>
                <div class="activity-content">
                    <span class="activity-title">${activity.title}</span>
                    <span class="activity-time">${this.formatTimeAgo(activity.time)}</span>
                </div>
            </div>
        `).join('');
    }

    /**
     * Format time ago
     */
    formatTimeAgo(date) {
        const seconds = Math.floor((new Date() - date) / 1000);

        if (seconds < 60) return 'Hace un momento';
        if (seconds < 3600) return `Hace ${Math.floor(seconds / 60)} min`;
        if (seconds < 86400) return `Hace ${Math.floor(seconds / 3600)} horas`;
        return date.toLocaleDateString();
    }

    /**
     * Show modal
     */
    showModal(title, content, buttons = []) {
        document.getElementById('modal-title').textContent = title;
        document.getElementById('modal-body').innerHTML = content;

        const footer = document.getElementById('modal-footer');
        footer.innerHTML = buttons.map(btn =>
            `<button class="btn ${btn.class}" onclick="${btn.action ? '' : ''}">${btn.text}</button>`
        ).join('');

        // Attach click handlers
        footer.querySelectorAll('button').forEach((el, i) => {
            el.onclick = buttons[i].action;
        });

        document.getElementById('modal-overlay').classList.remove('hidden');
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
    toast(title, message, type = 'info') {
        const container = document.getElementById('toast-container');
        const icons = {
            success: '✅',
            error: '❌',
            warning: '⚠️',
            info: 'ℹ️'
        };

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `
            <span class="toast-icon">${icons[type] || icons.info}</span>
            <div class="toast-content">
                <span class="toast-title">${title}</span>
                <span class="toast-message">${message}</span>
            </div>
        `;

        container.appendChild(toast);

        // Remove after 5 seconds
        setTimeout(() => {
            toast.style.animation = 'slideIn 0.3s ease reverse';
            setTimeout(() => toast.remove(), 300);
        }, 5000);
    }

    /**
     * Debounce helper
     */
    debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            const later = () => {
                clearTimeout(timeout);
                func(...args);
            };
            clearTimeout(timeout);
            timeout = setTimeout(later, wait);
        };
    }
}

// Initialize application
const app = new BeverageDashboard();
