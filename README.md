# Beverage Dashboard

Sistema completo de administración de refrescos con autenticación robusta, monitoreo asíncrono y ejecución de operaciones a nivel de sistema.

## Arquitectura

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│                 │     │                  │     │                 │
│    Frontend     │────▶│  Backend Node.js │────▶│   API Python    │
│   (Dashboard)   │     │   (Auth + API)   │     │ (System Ops)    │
│                 │◀────│                  │◀────│                 │
└─────────────────┘     └────────┬─────────┘     └─────────────────┘
        ▲                        │
        │                        ▼
        │               ┌──────────────────┐
        │               │                  │
        └───WebSocket───│     SQLite       │
                        │   (Database)     │
                        │                  │
                        └──────────────────┘
```

## Características

### Autenticación Robusta
- **JWT Access Tokens**: Tokens de acceso de corta duración (24h)
- **Refresh Tokens**: Tokens de actualización de larga duración (7 días)
- **Action Tokens**: Tokens de un solo uso para operaciones del sistema (5 min)
- **Roles**: Sistema de roles (admin/user)

### Backend Node.js
- API REST completa para gestión de refrescos
- WebSocket para actualizaciones en tiempo real
- Middleware de autenticación y autorización
- Logging de acciones del sistema

### API Python
- Ejecución de comandos a nivel de sistema operativo
- Operaciones asíncronas con reporte de progreso
- Backup de base de datos
- Sincronización de inventario
- Verificación de salud del sistema

### Dashboard Frontend
- Interfaz moderna y responsiva
- Gestión CRUD de refrescos
- Monitoreo en tiempo real via WebSocket
- Estadísticas e informes
- Panel de acciones del sistema

## Instalación

### Requisitos
- Node.js 18+
- Python 3.9+
- npm o yarn

### 1. Backend Node.js

```bash
cd backend-node
npm install
npm run start
```

El servidor iniciará en `http://localhost:3000`

### 2. API Python

```bash
cd api-python
python -m venv venv
source venv/bin/activate  # En Windows: venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

La API iniciará en `http://localhost:8000`

### 3. Frontend

El frontend se sirve automáticamente desde el backend Node.js en `http://localhost:3000`

## Uso

### Credenciales por defecto
- **Usuario**: admin
- **Contraseña**: admin123

### Endpoints API

#### Autenticación
```
POST /api/auth/login          - Iniciar sesión
POST /api/auth/register       - Registrar usuario
POST /api/auth/refresh        - Refrescar token
POST /api/auth/logout         - Cerrar sesión
POST /api/auth/action-token   - Obtener token de acción
GET  /api/auth/me             - Información del usuario
```

#### Refrescos
```
GET    /api/beverages         - Listar refrescos
GET    /api/beverages/:id     - Obtener refresco
POST   /api/beverages         - Crear refresco (admin)
PUT    /api/beverages/:id     - Actualizar refresco (admin)
PATCH  /api/beverages/:id/stock - Actualizar stock
DELETE /api/beverages/:id     - Eliminar refresco (admin)
GET    /api/beverages/types   - Listar tipos
GET    /api/beverages/brands  - Listar marcas
GET    /api/beverages/stats   - Estadísticas
```

#### Acciones del Sistema
```
POST /api/actions/execute       - Ejecutar acción (requiere action-token)
POST /api/actions/execute-async - Ejecutar acción asíncrona
GET  /api/actions               - Historial de acciones
GET  /api/actions/:id           - Detalle de acción
```

### Tipos de Acciones Disponibles
1. `sync_inventory` - Sincronizar inventario
2. `backup_database` - Crear backup de base de datos
3. `export_report` - Exportar reporte
4. `update_prices` - Actualizar precios
5. `system_check` - Verificación del sistema

### Flujo de Acción con Token

```javascript
// 1. Obtener action token
const tokenResponse = await fetch('/api/auth/action-token', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ actionType: 'sync_inventory' })
});
const { actionToken } = await tokenResponse.json();

// 2. Ejecutar acción con el token
const actionResponse = await fetch('/api/actions/execute', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'X-Action-Token': actionToken,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ parameters: {} })
});
```

### WebSocket

Conectar al WebSocket para recibir actualizaciones en tiempo real:

```javascript
const ws = new WebSocket(`ws://localhost:3000/ws?token=${accessToken}`);

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);

  switch(data.type) {
    case 'beverage_created':
    case 'beverage_updated':
    case 'beverage_deleted':
    case 'stock_updated':
    case 'action_progress':
    case 'action_completed':
    case 'action_failed':
      // Manejar eventos
      break;
  }
};
```

## Estructura del Proyecto

```
beverage-dashboard/
├── backend-node/
│   ├── src/
│   │   ├── server.js           # Servidor Express principal
│   │   ├── database/
│   │   │   └── init.js         # Inicialización de SQLite
│   │   ├── middleware/
│   │   │   └── auth.middleware.js  # Middleware de autenticación
│   │   ├── routes/
│   │   │   ├── auth.routes.js      # Rutas de autenticación
│   │   │   ├── beverage.routes.js  # Rutas de refrescos
│   │   │   └── action.routes.js    # Rutas de acciones
│   │   └── services/
│   │       └── websocket.service.js # Gestión de WebSocket
│   ├── package.json
│   └── .env
│
├── api-python/
│   ├── main.py                 # API FastAPI
│   ├── requirements.txt
│   └── .env
│
├── frontend/
│   ├── index.html              # Dashboard HTML
│   ├── css/
│   │   └── styles.css          # Estilos
│   └── js/
│       ├── api.js              # Cliente API
│       ├── websocket.js        # Cliente WebSocket
│       └── app.js              # Lógica de la aplicación
│
└── README.md
```

## Seguridad

- Contraseñas hasheadas con bcrypt (factor 12)
- Tokens JWT con expiración configurable
- Action tokens de un solo uso
- Validación de roles y permisos
- Protección contra CSRF mediante tokens
- Headers de seguridad configurados

## Licencia

MIT
