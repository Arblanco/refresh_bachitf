/**
 * API Client for Beverage Dashboard
 * Handles all HTTP requests with JWT authentication
 */

class ApiClient {
    constructor(baseUrl = 'http://localhost:3000/api') {
        this.baseUrl = baseUrl;
        this.accessToken = null;
        this.refreshToken = null;
        this.onUnauthorized = null;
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
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('user');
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

        this.setTokens(data.tokens.accessToken, data.tokens.refreshToken);
        this.setUser(data.user);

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

    async getActionToken(actionType, resourceId = null) {
        const response = await this.request('/auth/action-token', {
            method: 'POST',
            body: JSON.stringify({ actionType, resourceId })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to get action token');
        }

        return data;
    }

    // ============ Beverage Endpoints ============

    async getBeverages(params = {}) {
        const queryString = new URLSearchParams(params).toString();
        const response = await this.request(`/beverages${queryString ? '?' + queryString : ''}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch beverages');
        }

        return data;
    }

    async getBeverage(id) {
        const response = await this.request(`/beverages/${id}`);
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch beverage');
        }

        return data.beverage;
    }

    async createBeverage(beverageData) {
        const response = await this.request('/beverages', {
            method: 'POST',
            body: JSON.stringify(beverageData)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to create beverage');
        }

        return data.beverage;
    }

    async updateBeverage(id, beverageData) {
        const response = await this.request(`/beverages/${id}`, {
            method: 'PUT',
            body: JSON.stringify(beverageData)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to update beverage');
        }

        return data.beverage;
    }

    async updateStock(id, quantity, operation) {
        const response = await this.request(`/beverages/${id}/stock`, {
            method: 'PATCH',
            body: JSON.stringify({ quantity, operation })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to update stock');
        }

        return data.beverage;
    }

    async deleteBeverage(id) {
        const response = await this.request(`/beverages/${id}`, {
            method: 'DELETE'
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to delete beverage');
        }

        return data;
    }

    async getBeverageTypes() {
        const response = await this.request('/beverages/types');
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch types');
        }

        return data.types;
    }

    async getBeverageBrands() {
        const response = await this.request('/beverages/brands');
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch brands');
        }

        return data.brands;
    }

    async getBeverageStats() {
        const response = await this.request('/beverages/stats');
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Failed to fetch stats');
        }

        return data;
    }

    // ============ Action Endpoints ============

    async executeAction(actionToken, parameters = {}) {
        const response = await this.request('/actions/execute', {
            method: 'POST',
            headers: {
                'X-Action-Token': actionToken
            },
            body: JSON.stringify({ parameters })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error?.message || 'Action execution failed');
        }

        return data;
    }

    async executeActionAsync(actionToken, parameters = {}) {
        const response = await this.request('/actions/execute-async', {
            method: 'POST',
            headers: {
                'X-Action-Token': actionToken
            },
            body: JSON.stringify({ parameters })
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
}

// Create global instance
const api = new ApiClient();
