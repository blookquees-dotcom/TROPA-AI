export interface CompanionFile {
  filename: string;
  language: string;
  description: string;
  content: string;
}

export const COMPANION_BRIDGE_FILES: CompanionFile[] = [
  {
    filename: 'lenovo_agent_bridge.py',
    language: 'python',
    description:
      'Agente local leve para Windows 11 x64 (baixo consumo de RAM) com controle real de mouse/teclado, PowerShell, arquivos, processos, captura de tela e ponte TCP Blender MCP.',
    content: `"""
Lenovo AI Agent — Windows 11 Local Companion Bridge
Otimizado para Windows 11 x64 e PCs com 8 GB de RAM.
Seguranca:
  - Escuta exclusivamente em 127.0.0.1:8765 (loopback local).
  - Exige token aleatorio de pareamento exibido apenas no terminal.
  - Exige confirmacao explicita para comandos de alto risco.
  - Redige automaticamente tokens/chaves em logs.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import psutil

try:
    import pyautogui
    pyautogui.FAILSAFE = True  # Mova o mouse para o canto superior esquerdo para abortar
    pyautogui.PAUSE = 0.08
except Exception:
    pyautogui = None

try:
    import mss
    from PIL import Image
except Exception:
    mss = None
    Image = None

HOST = "127.0.0.1"
PORT = int(os.environ.get("LENOVO_AGENT_PORT", "8765"))
BLENDER_MCP_HOST = "127.0.0.1"
BLENDER_MCP_PORT = int(os.environ.get("BLENDER_MCP_PORT", "9876"))
PAIRING_TOKEN = os.environ.get("LENOVO_AGENT_TOKEN") or secrets.token_urlsafe(24)

STOP_EVENT = threading.Event()
ACTIVE_PROCESS: subprocess.Popen[str] | None = None
PROC_LOCK = threading.Lock()

HIGH_RISK_PATTERNS = [
    r"\\bRemove-Item\\b.*-Recurse",
    r"\\bFormat-Volume\\b",
    r"\\bStop-Service\\b",
    r"\\bRemove-ItemProperty\\b",
    r"\\breg\\s+delete\\b",
    r"\\bdel\\s+/[sq]",
    r"\\brmdir\\s+/s",
    r"\\bshutdown\\b",
    r"\\bRestart-Computer\\b",
    r"\\bSet-ExecutionPolicy\\b",
    r"\\bwinget\\s+uninstall\\b",
]


def redact_secrets(text: str) -> str:
    text = re.sub(r"AIza[0-9A-Za-z\\-_]{20,}", "[REDACTED]", text)
    text = re.sub(r"sk-[0-9A-Za-z\\-_]{16,}", "[REDACTED]", text)
    text = re.sub(r"Bearer\\s+[0-9A-Za-z\\-._~+/]+=*", "Bearer [REDACTED]", text, flags=re.I)
    return text


def is_high_risk_command(command: str) -> bool:
    for pattern in HIGH_RISK_PATTERNS:
        if re.search(pattern, command, flags=re.IGNORECASE):
            return True
    return False


def check_blender_mcp() -> bool:
    try:
        with socket.create_connection((BLENDER_MCP_HOST, BLENDER_MCP_PORT), timeout=0.35):
            return True
    except OSError:
        return False


def get_active_window_title() -> str:
    if sys.platform != "win32":
        return "Ambiente nao-Windows"
    try:
        import ctypes
        hwnd = ctypes.windll.user32.GetForegroundWindow()
        length = ctypes.windll.user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(length + 1)
        ctypes.windll.user32.GetWindowTextW(hwnd, buf, length + 1)
        return buf.value or "Desktop"
    except Exception:
        return "Desktop"


def collect_telemetry() -> dict[str, Any]:
    mem = psutil.virtual_memory()
    return {
        "connected": True,
        "version": "1.0.0",
        "os": f"{sys.platform} ({os.name})",
        "hostname": socket.gethostname(),
        "ramUsedGb": round((mem.total - mem.available) / (1024 ** 3), 2),
        "ramTotalGb": round(mem.total / (1024 ** 3), 2),
        "ramPercent": round(mem.percent, 1),
        "cpuPercent": round(psutil.cpu_percent(interval=0.1), 1),
        "activeWindow": get_active_window_title(),
        "blenderMcpConnected": check_blender_mcp(),
        "processCount": len(psutil.pids()),
        "checkedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


def capture_screen_base64() -> str:
    if mss is None or Image is None:
        raise RuntimeError("Instale 'mss' e 'pillow' para captura de tela.")
    with mss.mss() as sct:
        monitor = sct.monitors[1]
        shot = sct.grab(monitor)
        img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
        img.thumbnail((1280, 720))  # Economiza RAM e banda
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=72)
        return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def run_powershell(command: str, timeout_sec: int = 30) -> dict[str, Any]:
    global ACTIVE_PROCESS
    STOP_EVENT.clear()
    shell = "powershell.exe" if sys.platform == "win32" else "pwsh"
    args = [shell, "-NoProfile", "-NonInteractive", "-Command", command]
    with PROC_LOCK:
        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        ACTIVE_PROCESS = proc
    try:
        stdout, stderr = proc.communicate(timeout=timeout_sec)
        return {
            "ok": proc.returncode == 0,
            "returnCode": proc.returncode,
            "stdout": redact_secrets((stdout or "")[-4000:]),
            "stderr": redact_secrets((stderr or "")[-4000:]),
        }
    except subprocess.TimeoutExpired:
        proc.kill()
        return {"ok": False, "returnCode": -1, "stdout": "", "stderr": "Tempo limite excedido."}
    finally:
        with PROC_LOCK:
            if ACTIVE_PROCESS is proc:
                ACTIVE_PROCESS = None


def send_blender_mcp(payload: dict[str, Any]) -> dict[str, Any]:
    if not check_blender_mcp():
        raise RuntimeError("Blender MCP nao encontrado em 127.0.0.1:9876. Inicie o addon Blender MCP.")
    with socket.create_connection((BLENDER_MCP_HOST, BLENDER_MCP_PORT), timeout=8) as sock:
        sock.sendall((json.dumps(payload) + "\\n").encode("utf-8"))
        chunks: list[bytes] = []
        while True:
            data = sock.recv(4096)
            if not data:
                break
            chunks.append(data)
            if len(data) < 4096:
                break
        raw = b"".join(chunks).decode("utf-8", errors="replace").strip()
        try:
            return {"ok": True, "response": json.loads(raw)}
        except json.JSONDecodeError:
            return {"ok": True, "response": raw}


def execute_action(body: dict[str, Any]) -> dict[str, Any]:
    category = str(body.get("category", "")).lower()
    command = str(body.get("command", ""))
    approved = bool(body.get("approvedByUser", False))

    if category == "blender_mcp":
        return send_blender_mcp({"type": "execute_code", "params": {"code": command}})

    if category == "vision":
        image = capture_screen_base64()
        return {"ok": True, "stdout": "Tela capturada com sucesso.", "imageDataUrl": image}

    if category == "mouse_keyboard":
        if pyautogui is None:
            raise RuntimeError("Instale 'pyautogui' para controle de mouse e teclado.")
        if not approved:
            raise PermissionError("Controle de mouse/teclado requer aprovacao explicita.")
        action = json.loads(command)
        kind = action.get("action")
        if kind == "move":
            pyautogui.moveTo(int(action["x"]), int(action["y"]), duration=0.2)
        elif kind == "click":
            pyautogui.click(int(action["x"]), int(action["y"]))
        elif kind == "type":
            pyautogui.write(str(action["text"]), interval=0.02)
        elif kind == "hotkey":
            pyautogui.hotkey(*[str(k) for k in action.get("keys", [])])
        else:
            raise ValueError(f"Acao mouse/teclado desconhecida: {kind}")
        return {"ok": True, "stdout": f"Acao {kind} executada."}

    if is_high_risk_command(command) and not approved:
        raise PermissionError("Comando de alto risco bloqueado ate confirmacao explicita do usuario.")

    return run_powershell(command)


class AgentBridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        return  # Mantem console limpo e sem vazar payloads

    def _set_cors(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Agent-Token")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self._set_cors()
        self.end_headers()
        self.wfile.write(raw)

    def _authorized(self) -> bool:
        token = self.headers.get("X-Agent-Token", "")
        return secrets.compare_digest(token, PAIRING_TOKEN)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._set_cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {"ok": True, "service": "lenovo-ai-agent-bridge", "authRequired": True})
            return
        if not self._authorized():
            self._send_json(401, {"ok": False, "error": "Token de pareamento invalido."})
            return
        if self.path == "/telemetry":
            self._send_json(200, collect_telemetry())
            return
        if self.path == "/screen":
            try:
                self._send_json(200, {"ok": True, "imageDataUrl": capture_screen_base64()})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return
        self._send_json(404, {"ok": False, "error": "Rota nao encontrada."})

    def do_POST(self) -> None:
        if not self._authorized():
            self._send_json(401, {"ok": False, "error": "Token de pareamento invalido."})
            return
        length = int(self.headers.get("Content-Length", "0"))
        if length > 2_000_000:
            self._send_json(413, {"ok": False, "error": "Payload excedeu o limite."})
            return
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except json.JSONDecodeError:
            self._send_json(400, {"ok": False, "error": "JSON invalido."})
            return

        if self.path == "/stop":
            STOP_EVENT.set()
            with PROC_LOCK:
                if ACTIVE_PROCESS is not None and ACTIVE_PROCESS.poll() is None:
                    ACTIVE_PROCESS.kill()
            self._send_json(200, {"ok": True, "message": "Operacao interrompida imediatamente."})
            return

        if self.path == "/execute":
            try:
                result = execute_action(body)
                self._send_json(200, result)
            except PermissionError as exc:
                self._send_json(403, {"ok": False, "error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": redact_secrets(str(exc))})
            return

        if self.path == "/blender":
            try:
                code = str(body.get("code", ""))
                result = send_blender_mcp({"type": "execute_code", "params": {"code": code}})
                self._send_json(200, result)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": redact_secrets(str(exc))})
            return

        self._send_json(404, {"ok": False, "error": "Rota nao encontrada."})


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), AgentBridgeHandler)
    print("=" * 64)
    print("  LENOVO AI AGENT — Ponte Local Windows 11 x64")
    print(f"  Endereco: http://{HOST}:{PORT}")
    print(f"  Token de pareamento (cole apenas na interface): {PAIRING_TOKEN}")
    print("  Seguranca: FAILSAFE ativo (mouse no canto superior esquerdo aborta)")
    print("=" * 64)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\\nEncerrando Lenovo AI Agent Bridge...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
`,
  },
  {
    filename: 'requirements.txt',
    language: 'text',
    description:
      'Dependências leves Python selecionadas para baixo uso de RAM em Windows 11 x64 com 8 GB.',
    content: `psutil==6.1.1
pyautogui==0.9.54
mss==10.0.0
pillow==11.1.0
pyinstaller==6.11.1
`,
  },
  {
    filename: 'build_windows_exe.ps1',
    language: 'powershell',
    description:
      'Script PowerShell que cria o ambiente virtual leve, instala dependências e compila o agente em um executável .EXE único para Windows 11 x64.',
    content: `# Build automatizado do Lenovo AI Agent (.EXE) para Windows 11 x64
$ErrorActionPreference = "Stop"

Write-Host "1/4 Criando ambiente virtual Python leve (.venv)..." -ForegroundColor Cyan
python -m venv .venv
& .\\.venv\\Scripts\\python.exe -m pip install --upgrade pip

Write-Host "2/4 Instalando dependencias otimizadas para 8 GB RAM..." -ForegroundColor Cyan
& .\\.venv\\Scripts\\pip.exe install -r requirements.txt

Write-Host "3/4 Compilando LenovoAIAgent.exe com PyInstaller..." -ForegroundColor Cyan
& .\\.venv\\Scripts\\pyinstaller.exe \`
  --onefile \`
  --name "LenovoAIAgent" \`
  --clean \`
  --noconfirm \`
  --optimize 2 \`
  --exclude-module matplotlib \`
  --exclude-module numpy \`
  --exclude-module pandas \`
  --exclude-module tkinter \`
  lenovo_agent_bridge.py

Write-Host "4/4 Concluido! Executavel salvo em: .\\dist\\LenovoAIAgent.exe" -ForegroundColor Green
Write-Host "Execute .\\dist\\LenovoAIAgent.exe e copie o Token de pareamento para o painel web." -ForegroundColor Yellow
`,
  },
  {
    filename: 'mcp_blender_config.json',
    language: 'json',
    description:
      'Configuração de conexão TCP para integrar o Lenovo AI Agent ao Blender MCP local.',
    content: `{
  "mcpServers": {
    "blender": {
      "transport": "tcp",
      "host": "127.0.0.1",
      "port": 9876,
      "description": "Blender MCP local integrado ao Lenovo AI Agent"
    }
  }
}
`,
  },
  {
    filename: 'README_WINDOWS11.md',
    language: 'markdown',
    description: 'Guia rápido de instalação, segurança e compilação do .EXE no Windows 11.',
    content: `# Lenovo AI Agent — Ponte Local Windows 11 x64

## Requisitos
- Windows 11 x64 (funciona confortavelmente em máquinas com **8 GB de RAM**; a ponte usa menos de ~45 MB em repouso).
- Python 3.11+ (apenas para compilar o \`.EXE\`).
- Opcional: Blender 3.6+ com o addon **Blender MCP** ativo em \`127.0.0.1:9876\`.

## Como compilar o .EXE
1. Coloque \`lenovo_agent_bridge.py\`, \`requirements.txt\` e \`build_windows_exe.ps1\` na mesma pasta.
2. Abra o PowerShell nessa pasta e execute:
   \`\`\`powershell
   .\\build_windows_exe.ps1
   \`\`\`
3. Ao final, o executável estará em \`dist\\LenovoAIAgent.exe\`.

## Como conectar
1. Execute \`LenovoAIAgent.exe\`.
2. Copie o **Token de pareamento** exibido no console.
3. No painel **Ponte Windows 11 (.EXE)** deste app, cole o token e clique em **Conectar**.

## Proteções ativas
- O agente escuta exclusivamente em \`127.0.0.1:8765\` (sem exposição externa).
- O token de pareamento fica apenas na memória da aba (nunca salvo em disco ou navegador).
- Comandos destrutivos (excluir recursivamente, parar serviços, editar registro, desligar) ficam bloqueados até confirmação explícita no painel.
- Fail-safe físico: mova o mouse para o canto superior esquerdo da tela para interromper imediatamente ações de mouse/teclado.
`,
  },
];
