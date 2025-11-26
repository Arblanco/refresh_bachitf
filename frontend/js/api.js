/**
 * API Client for DB Refresh Manager
 * Handles all HTTP requests with JWT authentication and 2FA
 */

class ApiClient {
    constructor(baseUrl = 'http://localhost:3000/api') {
        this.baseUrl = baseUrl;
        this.accessToken = null;
        this.refreshToken = null;
        this.onUnauthorized = null;
        this.pending2FA = null;
    }

    /**
     * Initialize tokens from storage
     */
    init() {
        this.accessToken = localStorage.getItem('accessToken');
        this.refreshToken = localStorage.getItem('refreshToken');
    }

    /**
     * Store tokens
     */
    setTokens(accessToken, refreshToken) {
        this.accessToken = accessToken;
        this.refreshToken = refreshToken;
        localStorage.setItem('accessToken', accessToken);
        if (refreshToken) {
            localStorage.setItem('refreshToken', refreshToken);
        }
    }

    /**
     * Clear tokens
     */
    clearTokens() {
        this.accessToken = null;
        this.refreshToken = null;
        this.pending2FA = null;
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('user');
        localStorage.removeItem('pending2FA');
    }

    /**
     * Get stored user
     */
    getUser() {
        const user = localStorage.getItem('user');
        return user ? JSON.parse(user) : null;
    }

    /**
     * Store user
     */
    setUser(user) {
        localStorage.setItem('user', JSON.stringify(user));
    }

    /**
     * Make authenticated request
     */
    async request(endpoint, options = {}) {
        const url = `${this.baseUrl}${endpoint}`;
        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };

        if (this.accessToken) {
            headers['Authorization'] = `Bearer ${this.accessToken}`;
        }

        try {
            const response = await fetch(url, {
                ...options,
                headers
            });

            // Handle token expiration
            if (response.status === 401) {
                const data = await response.json();
                if (data.error?.code === 'TOKEN_EXPIRED') {
                    // Try to refresh token
                    const refreshed = await this.refreshAccessToken();
                    if (refreshed) {
                        // Retry request with new token
                        headers['Authorization'] = `Bearer ${this.accessToken}`;
                        return fetch(url, { ...options, headers });
                    }
                }

                // Token invalid or refresh failed
                this.clearTokens();
                if (this.onUnauthorized) {
                    this.onUnauthorized();
                }
                throw new Error('Unauthorized');
            }

            return response;
        } catch (error) {
            console.error('API request error:', error);
            throw error;
        }
    }

    /**
     * Refresh access token
     */
    async refreshAccessToken() {
        if (!this.refreshToken) return false;

        try {
            const response = await fetch(`${this.baseUrl}/auth/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refreshToken: this.refreshToken })
            });

            if (response.ok) {
                const data = await response.json();
                this.accessToken = data.tokens.accessToken;
                localStorage.setItem('accessToken', this.accessToken);
                return true;
            }
        } catch (error) {
            console.error('Token refresh failed:', error);
        }

        return false;
    }

    // ============ Auth Endpoints ============

    async login(username, password) {
        const response = await fetch(`${this.baseUrl}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Login failed');
        }

        // Check if 2FA is required
        if (data.requires2FA) {
            this.pending2FA = {
                tempToken: data.tempToken,
                email: data.email,
                userId: data.userId
            };
            localStorage.setItem('pending2FA', JSON.stringify(this.pending2FA));
            return { requires2FA: true, email: data.email };
        }

        this.setTokens(data.tokens.accessToken, data.tokens.refreshToken);
        this.setUser(data.user);

        return data;
    }

    async verify2FA(code) {
        if (!this.pending2FA) {
            this.pending2FA = JSON.parse(localStorage.getItem('pending2FA'));
        }

        if (!this.pending2FA) {
            throw new Error('No pending 2FA verification');
        }

        const response = await fetch(`${this.baseUrl}/auth/verify-2fa`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                tempToken: this.pending2FA.tempToken,
                code: code
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || '2FA verification failed');
        }

        this.pending2FA = null;
        localStorage.removeItem('pending2FA');

        this.setTokens(data.tokens.accessToken, data.tokens.refreshToken);
        this.setUser(data.user);

        return data;
    }

    async resend2FA() {
        if (!this.pending2FA) {
            this.pending2FA = JSON.parse(localStorage.getItem('pending2FA'));
        }

        if (!this.pending2FA) {
            throw new Error('No pending 2FA verification');
        }

        const response = await fetch(`${this.baseUrl}/auth/resend-2fa`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                tempToken: this.pending2FA.tempToken
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to resend code');
        }

        // Update temp token if new one is provided
        if (data.tempToken) {
            this.pending2FA.tempToken = data.tempToken;
            localStorage.setItem('pending2FA', JSON.stringify(this.pending2FA));
        }

        return data;
    }

    async register(username, email, password) {
        const response = await fetch(`${this.baseUrl}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, email, password })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Registration failed');
        }

        // Registration might require 2FA too
        if (data.requires2FA) {
            this.pending2FA = {
                tempToken: data.tempToken,
                email: data.email,
                userId: data.userId
            };
            localStorage.setItem('pending2FA', JSON.stringify(this.pending2FA));
            return { requires2FA: true, email: data.email };
        }

        this.setTokens(data.tokens.accessToken, data.tokens.refreshToken);
        this.setUser(data.user);

        return data;
    }

    async logout() {
        try {
            await this.request('/auth/logout', { method: 'POST' });
        } catch (error) {
            console.error('Logout error:', error);
        }
        this.clearTokens();
    }

    async getMe() {
        const response = await this.request('/auth/me');
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to get user info');
        }

        return data.user;
    }

    // ============ 2FA for Actions ============

    async request2FACode(actionType, resourceId = null) {
        const response = await this.request('/auth/request-action-2fa', {
            method: 'POST',
            body: JSON.stringify({ actionType, resourceId })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to request 2FA code');
        }

        return data;
    }

    async verifyAction2FA(actionType, code, resourceId = null) {
        const response = await this.request('/auth/verify-action-2fa', {
            method: 'POST',
            body: JSON.stringify({ actionType, code, resourceId })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to verify 2FA');
        }

        return data;
    }

    // ============ Database Endpoints ============

    async getDatabases(params = {}) {
        const queryString = new URLSearchParams(params).toString();
        const response = await this.request(`/databases${queryString ? '?' + queryString : ''}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch databases');
        }

        return data;
    }

    async getDatabase(id) {
        const response = await this.request(`/databases/${id}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch database');
        }

        return data.database;
    }

    async createDatabase(databaseData) {
        const response = await this.request('/databases', {
            method: 'POST',
            body: JSON.stringify(databaseData)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to create database');
        }

        return data.database;
    }

    async updateDatabase(id, databaseData) {
        const response = await this.request(`/databases/${id}`, {
            method: 'PUT',
            body: JSON.stringify(databaseData)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to update database');
        }

        return data.database;
    }

    async deleteDatabase(id) {
        const response = await this.request(`/databases/${id}`, {
            method: 'DELETE'
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to delete database');
        }

        return data;
    }

    async getDatabaseStats() {
        const response = await this.request('/databases/stats');
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch stats');
        }

        return data;
    }

    // ============ Refresh Operations ============

    async startRefresh(databaseId, refreshType, options = {}, actionToken) {
        const response = await this.request('/refresh/start', {
            method: 'POST',
            headers: actionToken ? { 'X-Action-Token': actionToken } : {},
            body: JSON.stringify({
                databaseId,
                refreshType,
                ...options
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to start refresh');
        }

        return data;
    }

    async getRefreshStatus(refreshId) {
        const response = await this.request(`/refresh/${refreshId}/status`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to get refresh status');
        }

        return data;
    }

    async cancelRefresh(refreshId) {
        const response = await this.request(`/refresh/${refreshId}/cancel`, {
            method: 'POST'
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to cancel refresh');
        }

        return data;
    }

    // ============ Action Endpoints ============

    async executeAction(actionType, parameters = {}, actionToken = null) {
        const headers = {};
        if (actionToken) {
            headers['X-Action-Token'] = actionToken;
        }

        const response = await this.request('/actions/execute', {
            method: 'POST',
            headers,
            body: JSON.stringify({ actionType, parameters })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Action execution failed');
        }

        return data;
    }

    async executeActionAsync(actionType, parameters = {}, actionToken = null) {
        const headers = {};
        if (actionToken) {
            headers['X-Action-Token'] = actionToken;
        }

        const response = await this.request('/actions/execute-async', {
            method: 'POST',
            headers,
            body: JSON.stringify({ actionType, parameters })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Action queue failed');
        }

        return data;
    }

    async getActionLogs(params = {}) {
        const queryString = new URLSearchParams(params).toString();
        const response = await this.request(`/actions${queryString ? '?' + queryString : ''}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch action logs');
        }

        return data.logs;
    }

    async getActionLog(id) {
        const response = await this.request(`/actions/${id}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch action log');
        }

        return data.log;
    }

    // ============ Settings Endpoints ============

    async getSettings() {
        const response = await this.request('/settings');
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch settings');
        }

        return data.settings;
    }

    async updateSettings(settings) {
        const response = await this.request('/settings', {
            method: 'PUT',
            body: JSON.stringify(settings)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to update settings');
        }

        return data.settings;
    }

    async testSmtpConnection(smtpSettings) {
        const response = await this.request('/settings/test-smtp', {
            method: 'POST',
            body: JSON.stringify(smtpSettings)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'SMTP test failed');
        }

        return data;
    }
}

// Create global instance
const api = new ApiClient();
