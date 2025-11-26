# DB Refresh Manager

Sistema de administracion de refresh de bases de datos standby con autenticacion 2FA, monitoreo asincrono y ejecucion de comandos a nivel de sistema operativo.

Inspirado en el diseno de Banco Ripley.

## Arquitectura

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│                 │     │                  │     │                 │
│    Frontend     │────▶│  Backend Node.js │────▶│   API Python    │
│  (Dashboard)    │     │  (Auth + 2FA)    │     │ (System Ops)    │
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

## Caracteristicas Principales

### Autenticacion con 2FA (Two-Factor Authentication)
- **Login con 2FA obligatorio**: Codigo de 6 digitos enviado por email
- **2FA para acciones criticas**: Las operaciones de refresh requieren verificacion adicional
- **JWT Access Tokens**: Tokens de acceso de corta duracion (24h)
- **Refresh Tokens**: Tokens de actualizacion de larga duracion (7 dias)
- **Action Tokens**: Tokens de un solo uso para operaciones del sistema (5 min)

### Gestion de Bases de Datos Standby
- Visualizacion del estado de bases de datos (Snapshot, Standby, Syncing, Ready)
- Ejecucion de refresh con progreso en tiempo real
- Monitoreo de SCN (System Change Number)
- Historial de operaciones

### Operaciones de Refresh
El proceso de refresh ejecuta los siguientes pasos:
1. Conectar a la base de datos
2. Verificar estado actual (SNAPSHOT)
3. Detener snapshot: `alter database end standby snapshot`
4. Convertir a standby: `alter database convert to physical standby`
5. Iniciar recuperacion: `alter database recover managed standby database`
6. Aplicar archived logs
7. Sincronizar con primary
8. Finalizar recuperacion: `alter database recover managed standby database cancel`
9. Convertir a snapshot: `alter database convert to snapshot standby`

### Backend Node.js
- API REST completa para gestion de bases de datos
- Sistema de 2FA integrado con envio de codigos por email
- WebSocket para actualizaciones en tiempo real
- Middleware de autenticacion y autorizacion
- Logging de acciones del sistema

### API Python
- Ejecucion de comandos a nivel de sistema operativo
- Operaciones asincronas con reporte de progreso
- Backup de base de datos
- Verificacion de salud del sistema

### Dashboard Frontend (Estilo Banco Ripley)
- Interfaz moderna con colores rojo (#E4032E), negro y blanco
- Login con verificacion 2FA
- Panel de control con estadisticas
- Gestion de bases de datos
- Seccion dedicada para refresh de standby
- Terminal con logs en tiempo real
- Notificaciones toast

## Instalacion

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

El servidor iniciara en `http://localhost:3000`

### 2. API Python

```bash
cd api-python
python -m venv venv
source venv/bin/activate  # En Windows: venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

La API iniciara en `http://localhost:8000`

### 3. Frontend

El frontend se sirve automaticamente desde el backend Node.js en `http://localhost:3000`

## Uso

### Credenciales por defecto
- **Usuario**: admin
- **Contrasena**: admin123

### Flujo de Login con 2FA

1. Ingresar usuario y contrasena
2. El sistema envia un codigo de 6 digitos al email registrado
3. El codigo se muestra en la consola del servidor (modo desarrollo)
4. Ingresar el codigo para completar el login

### Endpoints API

#### Autenticacion y 2FA
```
POST /api/auth/login              - Iniciar sesion (envia codigo 2FA)
POST /api/auth/verify-2fa         - Verificar codigo 2FA
POST /api/auth/resend-2fa         - Reenviar codigo 2FA
POST /api/auth/request-action-2fa - Solicitar 2FA para accion
POST /api/auth/verify-action-2fa  - Verificar 2FA para accion
POST /api/auth/register           - Registrar usuario
POST /api/auth/refresh            - Refrescar token
POST /api/auth/logout             - Cerrar sesion
GET  /api/auth/me                 - Informacion del usuario
```

#### Acciones del Sistema
```
POST /api/actions/execute       - Ejecutar accion (requiere action-token)
POST /api/actions/execute-async - Ejecutar accion asincrona
GET  /api/actions               - Historial de acciones
GET  /api/actions/:id           - Detalle de accion
```

### Tipos de Acciones Disponibles
1. `start_refresh` - Iniciar refresh de base de datos (requiere 2FA)
2. `backup_database` - Crear backup de base de datos (requiere 2FA)
3. `restore_snapshot` - Restaurar a snapshot anterior (requiere 2FA)
4. `emergency_stop` - Parada de emergencia (requiere 2FA)
5. `sync_inventory` - Sincronizar metadatos
6. `system_check` - Verificacion del sistema
7. `export_report` - Exportar reporte

### Flujo de Accion con 2FA

```javascript
// 1. Solicitar codigo 2FA para la accion
const request2FA = await fetch('/api/auth/request-action-2fa', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ actionType: 'start_refresh', resourceId: 'db-1' })
});

// 2. El usuario recibe el codigo por email y lo ingresa

// 3. Verificar codigo y obtener action token
const verify2FA = await fetch('/api/auth/verify-action-2fa', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ actionType: 'start_refresh', code: '123456' })
});
const { actionToken } = await verify2FA.json();

// 4. Ejecutar accion con el token
const actionResponse = await fetch('/api/actions/execute', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${accessToken}`,
    'X-Action-Token': actionToken,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ actionType: 'start_refresh', parameters: { databaseId: 'db-1' } })
});
```

### WebSocket

Conectar al WebSocket para recibir actualizaciones en tiempo real:

```javascript
const ws = new WebSocket(`ws://localhost:3000/ws?token=${accessToken}`);

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);

  switch(data.type) {
    case 'refresh_progress':
    case 'refresh_completed':
    case 'refresh_failed':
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
db-refresh-manager/
├── backend-node/
│   ├── src/
│   │   ├── server.js              # Servidor Express principal
│   │   ├── database/
│   │   │   └── init.js            # Inicializacion de SQLite
│   │   ├── middleware/
│   │   │   └── auth.middleware.js # Middleware de autenticacion
│   │   ├── routes/
│   │   │   ├── auth.routes.js     # Rutas de autenticacion y 2FA
│   │   │   └── action.routes.js   # Rutas de acciones
│   │   └── services/
│   │       └── websocket.service.js # Gestion de WebSocket
│   ├── package.json
│   └── .env
│
├── api-python/
│   ├── main.py                    # API FastAPI
│   ├── requirements.txt
│   └── .env
│
├── frontend/
│   ├── index.html                 # Dashboard HTML con 2FA
│   ├── css/
│   │   └── styles.css             # Estilos (tema Banco Ripley)
│   └── js/
│       ├── api.js                 # Cliente API con soporte 2FA
│       ├── websocket.js           # Cliente WebSocket
│       └── app.js                 # Logica de la aplicacion
│
└── README.md
```

## Seguridad

- **2FA obligatorio**: Para login y acciones criticas
- Contrasenas hasheadas con bcrypt (factor 12)
- Tokens JWT con expiracion configurable
- Action tokens de un solo uso
- Validacion de roles y permisos
- Limite de intentos de 2FA (maximo 3)
- Expiracion de codigos 2FA (5 minutos)

## Variables de Entorno

### Backend Node.js (.env)
```
PORT=3000
NODE_ENV=development
JWT_SECRET=your-jwt-secret
JWT_REFRESH_SECRET=your-refresh-secret
JWT_EXPIRES_IN=24h
JWT_REFRESH_EXPIRES_IN=7d
ACTION_TOKEN_SECRET=your-action-secret
ACTION_TOKEN_EXPIRES_IN=5m
TWOFA_SECRET=your-2fa-secret
DATABASE_PATH=./database/app.db
```

### API Python (.env)
```
INTERNAL_API_TOKEN=your-internal-token
DATA_DIR=./data
HOST=0.0.0.0
PORT=8000
```

## Demo

Para probar el sistema:

1. Iniciar el backend: `cd backend-node && npm start`
2. Abrir `http://localhost:3000` en el navegador
3. Ingresar credenciales: `admin` / `admin123`
4. El codigo 2FA aparecera en la consola del servidor
5. Ingresar el codigo para acceder al dashboard
6. Navegar a "Refresh Standby" para probar el proceso de refresh

## Licencia

MIT
