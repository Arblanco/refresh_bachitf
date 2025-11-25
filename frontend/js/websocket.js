/**
 * WebSocket Client for Real-time Updates
 */

class WebSocketClient {
    constructor(url = 'ws://localhost:3000/ws') {
        this.baseUrl = url;
        this.ws = null;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 2000;
        this.listeners = new Map();
        this.isConnected = false;
        this.onConnectionChange = null;
    }

    /**
     * Connect to WebSocket server
     */
    connect(token) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            return;
        }

        const url = `${this.baseUrl}?token=${token}`;

        try {
            this.ws = new WebSocket(url);

            this.ws.onopen = () => {
                console.log('[WebSocket] Connected');
                this.isConnected = true;
                this.reconnectAttempts = 0;

                if (this.onConnectionChange) {
                    this.onConnectionChange(true);
                }

                this.emit('connected', { timestamp: Date.now() });
            };

            this.ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    this.handleMessage(data);
                } catch (error) {
                    console.error('[WebSocket] Failed to parse message:', error);
                }
            };

            this.ws.onclose = (event) => {
                console.log('[WebSocket] Disconnected:', event.code, event.reason);
                this.isConnected = false;

                if (this.onConnectionChange) {
                    this.onConnectionChange(false);
                }

                this.emit('disconnected', { code: event.code, reason: event.reason });

                // Attempt to reconnect if not a normal close
                if (event.code !== 1000 && event.code !== 4001 && event.code !== 4003) {
                    this.attemptReconnect(token);
                }
            };

            this.ws.onerror = (error) => {
                console.error('[WebSocket] Error:', error);
                this.emit('error', { error });
            };

        } catch (error) {
            console.error('[WebSocket] Connection failed:', error);
        }
    }

    /**
     * Attempt to reconnect
     */
    attemptReconnect(token) {
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            console.log('[WebSocket] Max reconnect attempts reached');
            this.emit('max_reconnect_reached');
            return;
        }

        this.reconnectAttempts++;
        const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);

        console.log(`[WebSocket] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

        setTimeout(() => {
            this.connect(token);
        }, delay);
    }

    /**
     * Disconnect from server
     */
    disconnect() {
        if (this.ws) {
            this.ws.close(1000, 'User logout');
            this.ws = null;
        }
        this.isConnected = false;
        this.listeners.clear();
    }

    /**
     * Handle incoming message
     */
    handleMessage(data) {
        const { type, ...rest } = data;

        // Emit event to listeners
        this.emit(type, rest.data || rest);

        // Log certain messages
        if (['action_started', 'action_progress', 'action_completed', 'action_failed'].includes(type)) {
            console.log(`[WebSocket] ${type}:`, rest.data || rest);
        }
    }

    /**
     * Send message to server
     */
    send(type, data = {}) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            console.warn('[WebSocket] Not connected');
            return false;
        }

        try {
            this.ws.send(JSON.stringify({ type, ...data }));
            return true;
        } catch (error) {
            console.error('[WebSocket] Send failed:', error);
            return false;
        }
    }

    /**
     * Subscribe to a channel
     */
    subscribe(channel) {
        return this.send('subscribe', { channel });
    }

    /**
     * Unsubscribe from a channel
     */
    unsubscribe(channel) {
        return this.send('unsubscribe', { channel });
    }

    /**
     * Send ping
     */
    ping() {
        return this.send('ping');
    }

    /**
     * Add event listener
     */
    on(event, callback) {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, new Set());
        }
        this.listeners.get(event).add(callback);
    }

    /**
     * Remove event listener
     */
    off(event, callback) {
        if (this.listeners.has(event)) {
            this.listeners.get(event).delete(callback);
        }
    }

    /**
     * Emit event to listeners
     */
    emit(event, data) {
        if (this.listeners.has(event)) {
            this.listeners.get(event).forEach(callback => {
                try {
                    callback(data);
                } catch (error) {
                    console.error(`[WebSocket] Listener error for ${event}:`, error);
                }
            });
        }

        // Also emit to wildcard listeners
        if (this.listeners.has('*')) {
            this.listeners.get('*').forEach(callback => {
                try {
                    callback(event, data);
                } catch (error) {
                    console.error('[WebSocket] Wildcard listener error:', error);
                }
            });
        }
    }

    /**
     * Get connection status
     */
    getStatus() {
        if (!this.ws) return 'disconnected';

        switch (this.ws.readyState) {
            case WebSocket.CONNECTING:
                return 'connecting';
            case WebSocket.OPEN:
                return 'connected';
            case WebSocket.CLOSING:
                return 'closing';
            case WebSocket.CLOSED:
                return 'disconnected';
            default:
                return 'unknown';
        }
    }
}

// Create global instance
const wsClient = new WebSocketClient();
