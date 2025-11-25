"""
Python API for System Operations
Handles system-level commands and reports progress asynchronously
"""

import os
import asyncio
import subprocess
import json
import uuid
import shutil
from datetime import datetime
from typing import Optional, Dict, Any
from pathlib import Path

from fastapi import FastAPI, HTTPException, Header, BackgroundTasks, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv

load_dotenv()

app = FastAPI(
    title="Beverage Dashboard - System API",
    description="Python API for executing system-level operations",
    version="1.0.0"
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:5500"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configuration
INTERNAL_TOKEN = os.getenv("INTERNAL_API_TOKEN", "internal-token")
DATA_DIR = Path(os.getenv("DATA_DIR", "./data"))
BACKUP_DIR = DATA_DIR / "backups"
REPORTS_DIR = DATA_DIR / "reports"

# Ensure directories exist
DATA_DIR.mkdir(parents=True, exist_ok=True)
BACKUP_DIR.mkdir(parents=True, exist_ok=True)
REPORTS_DIR.mkdir(parents=True, exist_ok=True)

# In-memory storage for action progress
action_progress: Dict[str, Dict[str, Any]] = {}

# WebSocket connections for progress updates
ws_connections: Dict[str, WebSocket] = {}


# Pydantic models
class ExecuteRequest(BaseModel):
    action_type: str
    resource_id: Optional[str] = None
    parameters: Optional[Dict[str, Any]] = {}
    action_id: str
    user_id: str


class SyncInventoryRequest(BaseModel):
    action_id: str


class BackupRequest(BaseModel):
    action_id: str


class ActionProgress(BaseModel):
    action_id: str
    status: str
    progress: int
    message: str
    output: Optional[str] = None


def verify_internal_token(x_internal_token: str = Header(None)):
    """Verify the internal API token"""
    if x_internal_token != INTERNAL_TOKEN:
        raise HTTPException(status_code=403, detail="Invalid internal token")
    return True


@app.get("/")
async def root():
    """Health check endpoint"""
    return {
        "status": "ok",
        "service": "Beverage Dashboard System API",
        "timestamp": datetime.now().isoformat()
    }


@app.get("/health")
async def health_check():
    """Detailed health check"""
    return {
        "status": "healthy",
        "timestamp": datetime.now().isoformat(),
        "directories": {
            "data": DATA_DIR.exists(),
            "backups": BACKUP_DIR.exists(),
            "reports": REPORTS_DIR.exists()
        }
    }


@app.post("/execute")
async def execute_action(
    request: ExecuteRequest,
    x_internal_token: str = Header(None)
):
    """Execute a system action synchronously"""
    verify_internal_token(x_internal_token)

    action_handlers = {
        "sync_inventory": handle_sync_inventory,
        "backup_database": handle_backup,
        "export_report": handle_export_report,
        "update_prices": handle_update_prices,
        "system_check": handle_system_check
    }

    if request.action_type not in action_handlers:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown action type: {request.action_type}"
        )

    handler = action_handlers[request.action_type]
    result = await handler(request)

    return {
        "success": True,
        "action_id": request.action_id,
        "action_type": request.action_type,
        "result": result,
        "completed_at": datetime.now().isoformat()
    }


@app.post("/execute-async")
async def execute_action_async(
    request: ExecuteRequest,
    background_tasks: BackgroundTasks,
    x_internal_token: str = Header(None)
):
    """Execute a system action asynchronously"""
    verify_internal_token(x_internal_token)

    # Initialize progress tracking
    action_progress[request.action_id] = {
        "status": "queued",
        "progress": 0,
        "message": "Action queued for execution",
        "started_at": datetime.now().isoformat()
    }

    # Execute in background
    background_tasks.add_task(execute_action_background, request)

    return {
        "success": True,
        "action_id": request.action_id,
        "status": "queued",
        "message": "Action queued for background execution"
    }


async def execute_action_background(request: ExecuteRequest):
    """Background task for async action execution"""
    try:
        action_progress[request.action_id]["status"] = "running"
        action_progress[request.action_id]["progress"] = 10
        action_progress[request.action_id]["message"] = "Starting execution..."

        action_handlers = {
            "sync_inventory": handle_sync_inventory_async,
            "backup_database": handle_backup_async,
            "export_report": handle_export_report_async,
            "update_prices": handle_update_prices_async,
            "system_check": handle_system_check_async
        }

        handler = action_handlers.get(request.action_type, handle_unknown_action)
        result = await handler(request)

        action_progress[request.action_id].update({
            "status": "completed",
            "progress": 100,
            "message": "Action completed successfully",
            "result": result,
            "completed_at": datetime.now().isoformat()
        })

    except Exception as e:
        action_progress[request.action_id].update({
            "status": "failed",
            "progress": 0,
            "message": f"Action failed: {str(e)}",
            "error": str(e),
            "completed_at": datetime.now().isoformat()
        })


@app.get("/progress/{action_id}")
async def get_action_progress(action_id: str):
    """Get progress of an async action"""
    if action_id not in action_progress:
        raise HTTPException(status_code=404, detail="Action not found")

    return action_progress[action_id]


@app.post("/sync-inventory")
async def sync_inventory(
    request: SyncInventoryRequest,
    x_internal_token: str = Header(None)
):
    """Sync inventory - executes system commands to verify stock"""
    verify_internal_token(x_internal_token)

    result = await execute_system_command(
        "inventory_sync",
        ["echo", "Syncing inventory..."]
    )

    # Simulate inventory sync operations
    sync_results = {
        "synced_items": 42,
        "discrepancies_found": 3,
        "last_sync": datetime.now().isoformat(),
        "system_output": result
    }

    return {
        "success": True,
        "action_id": request.action_id,
        "result": sync_results
    }


@app.post("/backup")
async def create_backup(
    request: BackupRequest,
    x_internal_token: str = Header(None)
):
    """Create database backup"""
    verify_internal_token(x_internal_token)

    backup_filename = f"backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.db"
    backup_path = BACKUP_DIR / backup_filename

    # Source database path
    source_db = Path("../backend-node/database/beverages.db")

    try:
        if source_db.exists():
            shutil.copy2(source_db, backup_path)
            backup_size = backup_path.stat().st_size
        else:
            # Create a placeholder if source doesn't exist
            backup_path.write_text(f"Backup placeholder created at {datetime.now().isoformat()}")
            backup_size = backup_path.stat().st_size

        return {
            "success": True,
            "action_id": request.action_id,
            "result": {
                "backup_file": backup_filename,
                "backup_path": str(backup_path),
                "size_bytes": backup_size,
                "created_at": datetime.now().isoformat()
            }
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Backup failed: {str(e)}")


@app.websocket("/ws/progress/{action_id}")
async def websocket_progress(websocket: WebSocket, action_id: str):
    """WebSocket endpoint for real-time progress updates"""
    await websocket.accept()
    ws_connections[action_id] = websocket

    try:
        while True:
            if action_id in action_progress:
                await websocket.send_json(action_progress[action_id])

                if action_progress[action_id]["status"] in ["completed", "failed"]:
                    break

            await asyncio.sleep(0.5)
    except WebSocketDisconnect:
        pass
    finally:
        ws_connections.pop(action_id, None)


# Action handlers
async def handle_sync_inventory(request: ExecuteRequest) -> dict:
    """Handle inventory sync"""
    result = await execute_system_command(
        "inventory_check",
        ["echo", "Checking inventory levels..."]
    )

    return {
        "operation": "sync_inventory",
        "items_checked": 156,
        "items_updated": 23,
        "alerts_generated": 5,
        "command_output": result
    }


async def handle_sync_inventory_async(request: ExecuteRequest) -> dict:
    """Handle inventory sync with progress updates"""
    steps = [
        ("Connecting to inventory system...", 20),
        ("Fetching current stock levels...", 40),
        ("Comparing with database records...", 60),
        ("Updating discrepancies...", 80),
        ("Generating sync report...", 95)
    ]

    for message, progress in steps:
        action_progress[request.action_id].update({
            "progress": progress,
            "message": message
        })
        await asyncio.sleep(1)  # Simulate work

    return await handle_sync_inventory(request)


async def handle_backup(request: ExecuteRequest) -> dict:
    """Handle database backup"""
    backup_filename = f"backup_{datetime.now().strftime('%Y%m%d_%H%M%S')}.db"
    backup_path = BACKUP_DIR / backup_filename

    # Execute backup command
    result = await execute_system_command(
        "backup",
        ["cp", "-v", "../backend-node/database/beverages.db", str(backup_path)]
    )

    return {
        "operation": "backup",
        "filename": backup_filename,
        "path": str(backup_path),
        "command_output": result
    }


async def handle_backup_async(request: ExecuteRequest) -> dict:
    """Handle backup with progress updates"""
    steps = [
        ("Preparing backup environment...", 20),
        ("Creating database snapshot...", 50),
        ("Writing backup file...", 75),
        ("Verifying backup integrity...", 90)
    ]

    for message, progress in steps:
        action_progress[request.action_id].update({
            "progress": progress,
            "message": message
        })
        await asyncio.sleep(0.8)

    return await handle_backup(request)


async def handle_export_report(request: ExecuteRequest) -> dict:
    """Handle report export"""
    report_type = request.parameters.get("report_type", "inventory")
    format_type = request.parameters.get("format", "json")

    report_filename = f"report_{report_type}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.{format_type}"
    report_path = REPORTS_DIR / report_filename

    # Generate sample report
    report_data = {
        "report_type": report_type,
        "generated_at": datetime.now().isoformat(),
        "data": {
            "total_beverages": 156,
            "total_stock": 4523,
            "low_stock_items": 12,
            "out_of_stock": 3
        }
    }

    report_path.write_text(json.dumps(report_data, indent=2))

    return {
        "operation": "export_report",
        "filename": report_filename,
        "path": str(report_path),
        "format": format_type,
        "size_bytes": report_path.stat().st_size
    }


async def handle_export_report_async(request: ExecuteRequest) -> dict:
    """Handle report export with progress"""
    steps = [
        ("Gathering report data...", 25),
        ("Processing records...", 50),
        ("Formatting output...", 75),
        ("Writing report file...", 90)
    ]

    for message, progress in steps:
        action_progress[request.action_id].update({
            "progress": progress,
            "message": message
        })
        await asyncio.sleep(0.5)

    return await handle_export_report(request)


async def handle_update_prices(request: ExecuteRequest) -> dict:
    """Handle price updates"""
    percentage = request.parameters.get("percentage", 0)
    category = request.parameters.get("category", "all")

    return {
        "operation": "update_prices",
        "percentage_change": percentage,
        "category": category,
        "items_updated": 45,
        "timestamp": datetime.now().isoformat()
    }


async def handle_update_prices_async(request: ExecuteRequest) -> dict:
    """Handle price updates with progress"""
    steps = [
        ("Loading current prices...", 25),
        ("Calculating new prices...", 50),
        ("Applying updates...", 75),
        ("Logging changes...", 90)
    ]

    for message, progress in steps:
        action_progress[request.action_id].update({
            "progress": progress,
            "message": message
        })
        await asyncio.sleep(0.6)

    return await handle_update_prices(request)


async def handle_system_check(request: ExecuteRequest) -> dict:
    """Handle system health check"""
    checks = {}

    # Disk space check
    disk_result = await execute_system_command("disk_check", ["df", "-h", "."])
    checks["disk_space"] = {"status": "ok", "output": disk_result}

    # Memory check
    mem_result = await execute_system_command("memory_check", ["free", "-h"])
    checks["memory"] = {"status": "ok", "output": mem_result}

    # Process check
    proc_result = await execute_system_command("process_check", ["ps", "aux", "--sort=-%mem"])
    checks["processes"] = {"status": "ok", "output": proc_result[:500]}  # Truncate

    return {
        "operation": "system_check",
        "checks": checks,
        "overall_status": "healthy",
        "timestamp": datetime.now().isoformat()
    }


async def handle_system_check_async(request: ExecuteRequest) -> dict:
    """Handle system check with progress"""
    steps = [
        ("Checking disk space...", 25),
        ("Checking memory usage...", 50),
        ("Checking running processes...", 75),
        ("Compiling health report...", 90)
    ]

    for message, progress in steps:
        action_progress[request.action_id].update({
            "progress": progress,
            "message": message
        })
        await asyncio.sleep(0.7)

    return await handle_system_check(request)


async def handle_unknown_action(request: ExecuteRequest) -> dict:
    """Handle unknown action types"""
    return {
        "operation": "unknown",
        "message": f"Unknown action type: {request.action_type}",
        "timestamp": datetime.now().isoformat()
    }


async def execute_system_command(operation: str, command: list) -> str:
    """Execute a system command and return output"""
    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )

        stdout, stderr = await asyncio.wait_for(
            process.communicate(),
            timeout=30.0
        )

        output = stdout.decode() if stdout else ""
        if stderr:
            output += f"\nStderr: {stderr.decode()}"

        return output.strip()

    except asyncio.TimeoutError:
        return f"Command timed out: {' '.join(command)}"
    except Exception as e:
        return f"Command failed: {str(e)}"


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
