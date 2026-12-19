// server.ts
import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI as GoogleGenAI2 } from "@google/genai";
import { createServer as createViteServer } from "vite";

// src/lib/companionTemplates.ts
var COMPANION_BRIDGE_FILES = [
  {
    filename: "lenovo_agent_bridge.py",
    language: "python",
    description: "Agente local leve para Windows 11 x64 (baixo consumo de RAM) com controle real de mouse/teclado, PowerShell, arquivos, processos, captura de tela e ponte TCP Blender MCP.",
    content: `"""
Lenovo AI Agent \u2014 Windows 11 Local Companion Bridge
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
    print("  LENOVO AI AGENT \u2014 Ponte Local Windows 11 x64")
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
`
  },
  {
    filename: "requirements.txt",
    language: "text",
    description: "Depend\xEAncias leves Python selecionadas para baixo uso de RAM em Windows 11 x64 com 8 GB.",
    content: `psutil==6.1.1
pyautogui==0.9.54
mss==10.0.0
pillow==11.1.0
pyinstaller==6.11.1
`
  },
  {
    filename: "build_windows_exe.ps1",
    language: "powershell",
    description: "Script PowerShell que cria o ambiente virtual leve, instala depend\xEAncias e compila o agente em um execut\xE1vel .EXE \xFAnico para Windows 11 x64.",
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
`
  },
  {
    filename: "mcp_blender_config.json",
    language: "json",
    description: "Configura\xE7\xE3o de conex\xE3o TCP para integrar o Lenovo AI Agent ao Blender MCP local.",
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
`
  },
  {
    filename: "README_WINDOWS11.md",
    language: "markdown",
    description: "Guia r\xE1pido de instala\xE7\xE3o, seguran\xE7a e compila\xE7\xE3o do .EXE no Windows 11.",
    content: `# Lenovo AI Agent \u2014 Ponte Local Windows 11 x64

## Requisitos
- Windows 11 x64 (funciona confortavelmente em m\xE1quinas com **8 GB de RAM**; a ponte usa menos de ~45 MB em repouso).
- Python 3.11+ (apenas para compilar o \`.EXE\`).
- Opcional: Blender 3.6+ com o addon **Blender MCP** ativo em \`127.0.0.1:9876\`.

## Como compilar o .EXE
1. Coloque \`lenovo_agent_bridge.py\`, \`requirements.txt\` e \`build_windows_exe.ps1\` na mesma pasta.
2. Abra o PowerShell nessa pasta e execute:
   \`\`\`powershell
   .\\build_windows_exe.ps1
   \`\`\`
3. Ao final, o execut\xE1vel estar\xE1 em \`dist\\LenovoAIAgent.exe\`.

## Como conectar
1. Execute \`LenovoAIAgent.exe\`.
2. Copie o **Token de pareamento** exibido no console.
3. No painel **Ponte Windows 11 (.EXE)** deste app, cole o token e clique em **Conectar**.

## Prote\xE7\xF5es ativas
- O agente escuta exclusivamente em \`127.0.0.1:8765\` (sem exposi\xE7\xE3o externa).
- O token de pareamento fica apenas na mem\xF3ria da aba (nunca salvo em disco ou navegador).
- Comandos destrutivos (excluir recursivamente, parar servi\xE7os, editar registro, desligar) ficam bloqueados at\xE9 confirma\xE7\xE3o expl\xEDcita no painel.
- Fail-safe f\xEDsico: mova o mouse para o canto superior esquerdo da tela para interromper imediatamente a\xE7\xF5es de mouse/teclado.
`
  }
];

// server/providerVault.ts
import crypto from "crypto";
var VAULT_KEY = (() => {
  const seed = process.env.PROVIDER_VAULT_SECRET;
  if (seed && seed.length >= 16) {
    return crypto.createHash("sha256").update(seed).digest();
  }
  return crypto.randomBytes(32);
})();
var encryptedStore = /* @__PURE__ */ new Map();
var metaStore = /* @__PURE__ */ new Map();
function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", VAULT_KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}
function decryptSecret(record) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    VAULT_KEY,
    Buffer.from(record.iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(record.ciphertext, "base64")),
    decipher.final()
  ]);
  return plain.toString("utf8");
}
function maskApiKey(key) {
  const clean = key.trim();
  if (clean.length <= 8) return "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  return `${clean.slice(0, 4)}\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022${clean.slice(-4)}`;
}
function saveProviderKey(provider, rawKey) {
  const clean = rawKey.trim();
  encryptedStore.set(provider, encryptSecret(clean));
  metaStore.set(provider, { status: "unverified" });
  return getProviderMeta(provider);
}
function removeProviderKey(provider) {
  encryptedStore.delete(provider);
  metaStore.delete(provider);
  return getProviderMeta(provider);
}
function getProviderKey(provider) {
  const record = encryptedStore.get(provider);
  if (record) {
    try {
      return decryptSecret(record);
    } catch {
      return null;
    }
  }
  if (provider === "google" && process.env.GEMINI_API_KEY) {
    return process.env.GEMINI_API_KEY;
  }
  return null;
}
function hasCustomProviderKey(provider) {
  return encryptedStore.has(provider);
}
function setProviderStatus(provider, status, lastError) {
  metaStore.set(provider, {
    status,
    lastVerifiedAt: status === "connected" ? (/* @__PURE__ */ new Date()).toISOString() : void 0,
    lastError: lastError ? lastError.slice(0, 300) : void 0
  });
  return getProviderMeta(provider);
}
function getProviderMeta(provider) {
  const record = encryptedStore.get(provider);
  const storedMeta = metaStore.get(provider);
  if (record) {
    const plain = decryptSecret(record);
    return {
      configured: true,
      maskedKey: maskApiKey(plain),
      status: storedMeta?.status || "unverified",
      lastVerifiedAt: storedMeta?.lastVerifiedAt,
      lastError: storedMeta?.lastError,
      usesServerDefault: false
    };
  }
  if (provider === "google" && process.env.GEMINI_API_KEY) {
    return {
      configured: true,
      maskedKey: "Chave padr\xE3o do servidor",
      status: storedMeta?.status || "connected",
      lastVerifiedAt: storedMeta?.lastVerifiedAt,
      lastError: storedMeta?.lastError,
      usesServerDefault: true
    };
  }
  return {
    configured: false,
    maskedKey: "",
    status: "unverified",
    usesServerDefault: false
  };
}
function getAllProviderMetas() {
  const ids = [
    "elevenlabs",
    "cartesia",
    "google",
    "openai_tts",
    "openai",
    "xai",
    "openrouter"
  ];
  const out = {};
  for (const id of ids) {
    out[id] = getProviderMeta(id);
  }
  return out;
}

// server/providers.ts
import { GoogleGenAI } from "@google/genai";
var GEMINI_TTS_VOICES = [
  {
    id: "Kore",
    name: "Kore",
    provider: "google",
    gender: "female",
    language: "Multil\xEDngue (pt-BR / en-US)",
    accent: "Neutro claro",
    description: "Voz feminina equilibrada e natural via Gemini 3.8 Flash Lite TTS.",
    tier: "Conforme plano Google AI"
  },
  {
    id: "Puck",
    name: "Puck",
    provider: "google",
    gender: "male",
    language: "Multil\xEDngue (pt-BR / en-US)",
    accent: "Jovial",
    description: "Voz masculina din\xE2mica e expressiva via Gemini 3.8 Flash Lite TTS.",
    tier: "Conforme plano Google AI"
  },
  {
    id: "Charon",
    name: "Charon",
    provider: "google",
    gender: "male",
    language: "Multil\xEDngue (pt-BR / en-US)",
    accent: "Grave executivo",
    description: "Voz masculina calma e profunda para assistente pessoal.",
    tier: "Conforme plano Google AI"
  },
  {
    id: "Fenrir",
    name: "Fenrir",
    provider: "google",
    gender: "male",
    language: "Multil\xEDngue (pt-BR / en-US)",
    accent: "Firme",
    description: "Voz masculina assertiva com \xF3tima dic\xE7\xE3o t\xE9cnica.",
    tier: "Conforme plano Google AI"
  },
  {
    id: "Zephyr",
    name: "Zephyr",
    provider: "google",
    gender: "female",
    language: "Multil\xEDngue (pt-BR / en-US)",
    accent: "Suave",
    description: "Voz feminina leve e acolhedora para conversa\xE7\xE3o cont\xEDnua.",
    tier: "Conforme plano Google AI"
  }
];
var OPENAI_TTS_VOICES = [
  { id: "alloy", name: "Alloy", provider: "openai_tts", gender: "neutral", language: "Multil\xEDngue", accent: "Neutro", description: "Voz vers\xE1til e equilibrada (modelo tts-1).", tier: "Requer cr\xE9ditos OpenAI" },
  { id: "echo", name: "Echo", provider: "openai_tts", gender: "male", language: "Multil\xEDngue", accent: "Claro", description: "Voz masculina n\xEDtida (modelo tts-1).", tier: "Requer cr\xE9ditos OpenAI" },
  { id: "fable", name: "Fable", provider: "openai_tts", gender: "neutral", language: "Multil\xEDngue", accent: "Expressivo", description: "Voz expressiva para explica\xE7\xF5es e leitura (modelo tts-1).", tier: "Requer cr\xE9ditos OpenAI" },
  { id: "onyx", name: "Onyx", provider: "openai_tts", gender: "male", language: "Multil\xEDngue", accent: "Grave", description: "Voz masculina encorpada estilo assistente executivo (modelo tts-1).", tier: "Requer cr\xE9ditos OpenAI" },
  { id: "nova", name: "Nova", provider: "openai_tts", gender: "female", language: "Multil\xEDngue", accent: "Vibrante", description: "Voz feminina natural e calorosa (modelo tts-1).", tier: "Requer cr\xE9ditos OpenAI" },
  { id: "shimmer", name: "Shimmer", provider: "openai_tts", gender: "female", language: "Multil\xEDngue", accent: "Suave", description: "Voz feminina serena e fluida (modelo tts-1).", tier: "Requer cr\xE9ditos OpenAI" }
];
var BUILTIN_GEMINI_MODELS = [
  {
    id: "gemini-helium",
    name: "Gemini Helium (Padr\xE3o)",
    provider: "google",
    description: "R\xE1pido, multimodal e suporta racioc\xEDnio profundo (thinking_level high)."
  },
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen",
    provider: "google",
    description: "Excelente equil\xEDbrio entre racioc\xEDnio avan\xE7ado e baixa lat\xEAncia."
  },
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash Lite",
    provider: "google",
    description: "Alt\xEDssima velocidade e baixo custo para tarefas r\xE1pidas."
  }
];
function inferGender(label) {
  const l = (label || "").toLowerCase();
  if (l.includes("female") || l.includes("woman") || l.includes("femin")) return "female";
  if (l.includes("male") || l.includes("man") || l.includes("mascul")) return "male";
  return "neutral";
}
function getAudioClient(apiKey) {
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
async function verifyProvider(provider) {
  const key = getProviderKey(provider);
  if (!key) {
    setProviderStatus(provider, "error", "Nenhuma chave de API configurada.");
    return { ok: false, message: "Salve uma chave de API v\xE1lida antes de verificar." };
  }
  try {
    if (provider === "elevenlabs") {
      const res = await fetch("https://api.elevenlabs.io/v1/voices", {
        headers: { "xi-api-key": key }
      });
      if (!res.ok) {
        const msg = res.status === 401 ? "Chave ElevenLabs inv\xE1lida ou sem permiss\xE3o." : `ElevenLabs HTTP ${res.status}`;
        setProviderStatus(provider, "error", msg);
        return { ok: false, message: msg };
      }
      const data = await res.json();
      const count = Array.isArray(data?.voices) ? data.voices.length : 0;
      setProviderStatus(provider, "connected");
      return { ok: true, message: `Conectado ao ElevenLabs. ${count} vozes encontradas na conta.` };
    }
    if (provider === "cartesia") {
      const res = await fetch("https://api.cartesia.ai/voices", {
        headers: {
          "X-API-Key": key,
          "Cartesia-Version": "2024-06-10"
        }
      });
      if (!res.ok) {
        const msg = res.status === 401 ? "Chave Cartesia inv\xE1lida ou revogada." : `Cartesia HTTP ${res.status}`;
        setProviderStatus(provider, "error", msg);
        return { ok: false, message: msg };
      }
      const data = await res.json();
      const count = Array.isArray(data) ? data.length : Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, "connected");
      return { ok: true, message: `Conectado \xE0 Cartesia. ${count} vozes dispon\xEDveis.` };
    }
    if (provider === "google") {
      if (!hasCustomProviderKey("google") && process.env.GEMINI_API_KEY) {
        setProviderStatus(provider, "connected");
        return { ok: true, message: "Conectado usando a chave Google AI configurada no servidor." };
      }
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
      if (!res.ok) {
        const msg = res.status === 400 || res.status === 403 ? "Chave Google AI / Gemini inv\xE1lida ou restrita." : `Google AI HTTP ${res.status}`;
        setProviderStatus(provider, "error", msg);
        return { ok: false, message: msg };
      }
      const data = await res.json();
      const count = Array.isArray(data?.models) ? data.models.length : 0;
      setProviderStatus(provider, "connected");
      return { ok: true, message: `Conectado ao Google AI Studio. ${count} modelos retornados.` };
    }
    if (provider === "openai" || provider === "openai_tts") {
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: { Authorization: `Bearer ${key}` }
      });
      if (!res.ok) {
        const msg = res.status === 401 ? "Chave OpenAI inv\xE1lida ou expirada." : `OpenAI HTTP ${res.status}`;
        setProviderStatus(provider, "error", msg);
        return { ok: false, message: msg };
      }
      const data = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, "connected");
      return { ok: true, message: `Conectado \xE0 OpenAI. ${count} modelos acess\xEDveis nesta conta.` };
    }
    if (provider === "xai") {
      const res = await fetch("https://api.x.ai/v1/models", {
        headers: { Authorization: `Bearer ${key}` }
      });
      if (!res.ok) {
        const msg = res.status === 401 ? "Chave xAI (Grok) inv\xE1lida ou expirada." : `xAI HTTP ${res.status}`;
        setProviderStatus(provider, "error", msg);
        return { ok: false, message: msg };
      }
      const data = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, "connected");
      return { ok: true, message: `Conectado \xE0 xAI Grok. ${count} modelos retornados.` };
    }
    if (provider === "openrouter") {
      const res = await fetch("https://openrouter.ai/api/v1/models", {
        headers: { Authorization: `Bearer ${key}` }
      });
      if (!res.ok) {
        const msg = res.status === 401 ? "Chave OpenRouter inv\xE1lida." : `OpenRouter HTTP ${res.status}`;
        setProviderStatus(provider, "error", msg);
        return { ok: false, message: msg };
      }
      const data = await res.json();
      const count = Array.isArray(data?.data) ? data.data.length : 0;
      setProviderStatus(provider, "connected");
      return { ok: true, message: `Conectado ao OpenRouter. ${count} modelos listados.` };
    }
    return { ok: false, message: "Provedor n\xE3o suportado." };
  } catch (err) {
    const msg = err?.message || "Falha de rede ao verificar o provedor.";
    setProviderStatus(provider, "error", msg);
    return { ok: false, message: msg };
  }
}
async function fetchVoicesForProvider(provider) {
  const key = getProviderKey(provider);
  if (!key) {
    throw new Error("Configure e verifique a chave de API deste provedor primeiro.");
  }
  if (provider === "google") {
    return GEMINI_TTS_VOICES;
  }
  if (provider === "openai_tts") {
    return OPENAI_TTS_VOICES;
  }
  if (provider === "elevenlabs") {
    const res = await fetch("https://api.elevenlabs.io/v1/voices", {
      headers: { "xi-api-key": key }
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? "Chave ElevenLabs inv\xE1lida." : `Erro HTTP ${res.status} ao listar vozes.`);
    }
    const data = await res.json();
    const list = Array.isArray(data?.voices) ? data.voices : [];
    return list.map((v) => ({
      id: String(v.voice_id),
      name: String(v.name || v.voice_id),
      provider: "elevenlabs",
      gender: inferGender(v.labels?.gender),
      language: String(v.labels?.language || "Multil\xEDngue"),
      accent: String(v.labels?.accent || "Padr\xE3o"),
      description: String(v.labels?.description || v.description || `Categoria: ${v.category || "padr\xE3o"}`),
      tier: v.category === "premade" ? "Inclu\xEDda na conta (sujeita \xE0 cota)" : String(v.category || "Conta")
    }));
  }
  if (provider === "cartesia") {
    const res = await fetch("https://api.cartesia.ai/voices", {
      headers: {
        "X-API-Key": key,
        "Cartesia-Version": "2024-06-10"
      }
    });
    if (!res.ok) {
      throw new Error(res.status === 401 ? "Chave Cartesia inv\xE1lida." : `Erro HTTP ${res.status} ao listar vozes.`);
    }
    const data = await res.json();
    const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    return list.slice(0, 80).map((v) => ({
      id: String(v.id),
      name: String(v.name || v.id),
      provider: "cartesia",
      gender: inferGender(v.gender || v.description),
      language: String(v.language || "en"),
      accent: String(v.accent || "Natural"),
      description: String(v.description || "Voz Sonic Cartesia."),
      tier: v.is_public ? "P\xFAblica (sujeita \xE0 cota)" : "Conta privada"
    }));
  }
  return [];
}
async function fetchModelsForProvider(provider) {
  if (provider === "google") {
    return BUILTIN_GEMINI_MODELS;
  }
  const key = getProviderKey(provider);
  if (!key) {
    throw new Error("Configure e verifique a chave de API deste provedor primeiro.");
  }
  if (provider === "openai") {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${key}` }
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status} ao listar modelos.`);
    const data = await res.json();
    const raw = Array.isArray(data?.data) ? data.data : [];
    return raw.filter((m) => /^(gpt-|o1|o3|o4)/i.test(String(m.id || ""))).filter((m) => !/(realtime|audio|transcribe|tts|whisper|embedding|image)/i.test(String(m.id || ""))).slice(0, 40).map((m) => ({
      id: String(m.id),
      name: String(m.id),
      provider: "openai",
      description: "Modelo retornado diretamente pela API OpenAI da sua conta."
    }));
  }
  if (provider === "xai") {
    const res = await fetch("https://api.x.ai/v1/models", {
      headers: { Authorization: `Bearer ${key}` }
    });
    if (!res.ok) throw new Error(`xAI HTTP ${res.status} ao listar modelos.`);
    const data = await res.json();
    const raw = Array.isArray(data?.data) ? data.data : [];
    return raw.map((m) => ({
      id: String(m.id),
      name: String(m.id),
      provider: "xai",
      description: "Modelo Grok retornado diretamente pela API xAI."
    }));
  }
  if (provider === "openrouter") {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Authorization: `Bearer ${key}` }
    });
    if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status} ao listar modelos.`);
    const data = await res.json();
    const raw = Array.isArray(data?.data) ? data.data : [];
    const sorted = raw.sort((a, b) => {
      const aFree = a?.pricing?.prompt === "0" && a?.pricing?.completion === "0";
      const bFree = b?.pricing?.prompt === "0" && b?.pricing?.completion === "0";
      return Number(bFree) - Number(aFree);
    });
    return sorted.slice(0, 50).map((m) => {
      const isFree = m?.pricing?.prompt === "0" && m?.pricing?.completion === "0";
      return {
        id: String(m.id),
        name: String(m.name || m.id),
        provider: "openrouter",
        isFree,
        description: isFree ? "Listado como gratuito pelo OpenRouter (sujeito a limites de taxa)." : "Modelo compat\xEDvel via OpenRouter."
      };
    });
  }
  return [];
}
async function synthesizeSpeechBuffer(params) {
  const key = getProviderKey(params.provider);
  if (!key) {
    throw new Error("Chave de API n\xE3o configurada para o provedor de voz selecionado.");
  }
  const text = params.text.trim().slice(0, 1200);
  if (!text) {
    throw new Error("Texto vazio para s\xEDntese de voz.");
  }
  if (params.provider === "elevenlabs") {
    const voiceId = params.voiceId.trim();
    if (!/^[A-Za-z0-9_-]{4,80}$/.test(voiceId)) {
      throw new Error("ID de voz ElevenLabs inv\xE1lido.");
    }
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?optimize_streaming_latency=3`,
      {
        method: "POST",
        headers: {
          "xi-api-key": key,
          "Content-Type": "application/json",
          Accept: "audio/mpeg"
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_flash_v2_5",
          voice_settings: { stability: 0.5, similarity_boost: 0.75 }
        })
      }
    );
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`ElevenLabs falhou (${res.status}): ${errText.slice(0, 200)}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType: "audio/mpeg" };
  }
  if (params.provider === "cartesia") {
    const res = await fetch("https://api.cartesia.ai/tts/bytes", {
      method: "POST",
      headers: {
        "X-API-Key": key,
        "Cartesia-Version": "2024-06-10",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model_id: "sonic-2",
        transcript: text,
        voice: { mode: "id", id: params.voiceId },
        output_format: { container: "wav", encoding: "pcm_s16le", sample_rate: 24e3 },
        language: params.language?.startsWith("en") ? "en" : "pt"
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Cartesia falhou (${res.status}): ${errText.slice(0, 200)}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType: "audio/wav" };
  }
  if (params.provider === "openai_tts") {
    const allowedVoices = /* @__PURE__ */ new Set(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]);
    const voice2 = allowedVoices.has(params.voiceId) ? params.voiceId : "onyx";
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "tts-1",
        input: text,
        voice: voice2,
        response_format: "mp3"
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`OpenAI TTS falhou (${res.status}): ${errText.slice(0, 200)}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), contentType: "audio/mpeg" };
  }
  const allowedGeminiVoices = /* @__PURE__ */ new Set(["Kore", "Puck", "Charon", "Fenrir", "Zephyr"]);
  const voice = allowedGeminiVoices.has(params.voiceId) ? params.voiceId : "Kore";
  const client = getAudioClient(key);
  const interaction = await client.interactions.create({
    model: "gemini-3.8-flash-lite-tts",
    input: [
      {
        type: "text",
        text,
        annotations: [
          {
            type: "speech_metadata",
            style: "Clear, calm, friendly executive assistant voice"
          }
        ]
      }
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [
        {
          language: params.language || "pt-BR",
          voice
        }
      ]
    },
    store: false
  });
  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error("O modelo Gemini TTS n\xE3o retornou \xE1udio.");
  }
  return {
    buffer: Buffer.from(audio.data, "base64"),
    contentType: audio.mime_type || "audio/wav"
  };
}
async function callExternalChatCompletion(params) {
  const key = getProviderKey(params.provider);
  if (!key) {
    throw new Error(`Configure a chave de API do provedor ${params.provider} nas Configura\xE7\xF5es.`);
  }
  const endpointMap = {
    openai: "https://api.openai.com/v1/chat/completions",
    xai: "https://api.x.ai/v1/chat/completions",
    openrouter: "https://openrouter.ai/api/v1/chat/completions"
  };
  const payload = {
    model: params.model,
    messages: [
      { role: "system", content: params.systemInstruction },
      ...params.messages
    ]
  };
  if (params.jsonMode) {
    payload.response_format = { type: "json_object" };
  }
  const res = await fetch(endpointMap[params.provider], {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${params.provider} HTTP ${res.status}: ${text.slice(0, 260)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error(`O provedor ${params.provider} n\xE3o retornou texto.`);
  }
  return content;
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT || 3e3);
var DEFAULT_GEMINI_MODEL = "gemini-helium";
var ALLOWED_PROVIDERS = /* @__PURE__ */ new Set([
  "elevenlabs",
  "cartesia",
  "google",
  "openai_tts",
  "openai",
  "xai",
  "openrouter"
]);
var ALLOWED_VOICE_PROVIDERS = /* @__PURE__ */ new Set(["elevenlabs", "cartesia", "google", "openai_tts"]);
var ALLOWED_AI_PROVIDERS = /* @__PURE__ */ new Set(["google", "openai", "xai", "openrouter"]);
var ALLOWED_THINKING = /* @__PURE__ */ new Set(["low", "medium", "high"]);
function getGeminiClient() {
  const apiKey = getProviderKey("google") || process.env.GEMINI_API_KEY;
  return new GoogleGenAI2({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function normalizeThinkingLevel(value) {
  if (typeof value === "string" && ALLOWED_THINKING.has(value)) {
    return value;
  }
  return "high";
}
function redactSecrets(text) {
  return text.replace(/AIza[0-9A-Za-z\-_]{20,}/g, "[REDACTED]").replace(/sk-[0-9A-Za-z\-_]{16,}/g, "[REDACTED]").replace(/ghp_[0-9A-Za-z]{20,}/g, "[REDACTED]").replace(/Bearer\s+[0-9A-Za-z\-._~+/]+=*/gi, "Bearer [REDACTED]");
}
function sanitizeHeader(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim();
}
function extractThoughtSummary(interaction) {
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const thoughts = [];
  for (const step of steps) {
    if (step?.type === "thought" && Array.isArray(step.summary)) {
      const text = step.summary.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("");
      if (text.trim()) thoughts.push(text.trim());
    }
  }
  return thoughts.join("\n\n");
}
function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 10 ? token : null;
}
function parseDataUrlImage(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  if (match[2].length > 8e6) return null;
  return { mime_type: match[1], data: match[2] };
}
function encodeMimeHeader(value) {
  const clean = sanitizeHeader(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, "utf-8").toString("base64")}?=`;
}
function buildRawEmailBase64Url(params) {
  const mime = [
    `To: ${sanitizeHeader(params.to)}`,
    `Subject: ${encodeMimeHeader(params.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(params.body || "", "utf-8").toString("base64")
  ].join("\r\n");
  return Buffer.from(mime, "utf-8").toString("base64url");
}
function decodeGmailBody(payload) {
  if (!payload) return "";
  if (payload.body?.data && (!payload.mimeType || payload.mimeType === "text/plain")) {
    return Buffer.from(payload.body.data, "base64url").toString("utf-8");
  }
  const parts = Array.isArray(payload.parts) ? payload.parts : [];
  for (const part of parts) {
    if (part.mimeType === "text/plain" && part.body?.data) {
      return Buffer.from(part.body.data, "base64url").toString("utf-8");
    }
  }
  for (const part of parts) {
    const nested = decodeGmailBody(part);
    if (nested) return nested;
  }
  if (payload.body?.data) {
    const raw = Buffer.from(payload.body.data, "base64url").toString("utf-8");
    return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }
  return "";
}
function getHeader(headers, name) {
  if (!Array.isArray(headers)) return "";
  const found = headers.find((h) => h.name?.toLowerCase() === name.toLowerCase());
  return found?.value || "";
}
function formatProviderError(error) {
  const rawMessage = redactSecrets(String(error?.message || "Erro ao comunicar com o provedor."));
  if (rawMessage.includes("403") || rawMessage.includes("PERMISSION_DENIED") || rawMessage.includes("API_KEY_INVALID")) {
    return {
      status: 403,
      message: "Verifique a chave de API configurada nas Configura\xE7\xF5es ou em Settings > Secrets."
    };
  }
  if (rawMessage.includes("429") || rawMessage.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      message: "Limite tempor\xE1rio de requisi\xE7\xF5es atingido. Aguarde alguns segundos e tente novamente."
    };
  }
  return { status: 500, message: rawMessage };
}
function stripJsonFences(text) {
  return text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}
var PLAN_SCHEMA = {
  type: "object",
  properties: {
    assistantMessage: { type: "string" },
    needsUserApproval: { type: "boolean" },
    errorRecoveryNote: { type: "string" },
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          category: {
            type: "string",
            enum: [
              "mouse_keyboard",
              "apps",
              "browser",
              "powershell",
              "files",
              "install",
              "processes",
              "vision",
              "blender_mcp",
              "gmail",
              "voice"
            ]
          },
          description: { type: "string" },
          tool: { type: "string" },
          command: { type: "string" },
          riskLevel: { type: "string", enum: ["low", "medium", "high"] },
          requiresApproval: { type: "boolean" },
          reversible: { type: "boolean" },
          expectedOutcome: { type: "string" },
          fallbackHint: { type: "string" }
        },
        required: [
          "id",
          "title",
          "category",
          "description",
          "tool",
          "command",
          "riskLevel",
          "requiresApproval",
          "reversible",
          "expectedOutcome",
          "fallbackHint"
        ]
      }
    }
  },
  required: ["assistantMessage", "needsUserApproval", "errorRecoveryNote", "steps"]
};
var RECOVERY_SCHEMA = {
  type: "object",
  properties: {
    diagnosis: { type: "string" },
    suggestedFixCommand: { type: "string" },
    explanation: { type: "string" },
    requiresApproval: { type: "boolean" },
    riskLevel: { type: "string", enum: ["low", "medium", "high"] }
  },
  required: ["diagnosis", "suggestedFixCommand", "explanation", "requiresApproval", "riskLevel"]
};
var DRAFT_SCHEMA = {
  type: "object",
  properties: {
    subject: { type: "string" },
    body: { type: "string" }
  },
  required: ["subject", "body"]
};
async function createApp() {
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      app: "TROPA AI",
      model: DEFAULT_GEMINI_MODEL,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY)
    });
  });
  app.get("/api/companion/bundle", (_req, res) => {
    res.json({ files: COMPANION_BRIDGE_FILES });
  });
  app.get("/api/providers", (_req, res) => {
    res.json({ providers: getAllProviderMetas() });
  });
  app.post("/api/providers/:provider/key", (req, res) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Provedor inv\xE1lido." });
      return;
    }
    const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
    if (apiKey.length < 8 || apiKey.length > 300) {
      res.status(400).json({ error: "Informe uma chave de API v\xE1lida." });
      return;
    }
    const meta = saveProviderKey(provider, apiKey);
    res.json({ ok: true, provider: meta });
  });
  app.delete("/api/providers/:provider/key", (req, res) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Provedor inv\xE1lido." });
      return;
    }
    const meta = removeProviderKey(provider);
    res.json({ ok: true, provider: meta });
  });
  app.post("/api/providers/:provider/verify", async (req, res) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Provedor inv\xE1lido." });
      return;
    }
    const result = await verifyProvider(provider);
    res.status(result.ok ? 200 : 400).json({
      ...result,
      provider: getAllProviderMetas()[provider]
    });
  });
  app.get("/api/providers/:provider/voices", async (req, res) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_VOICE_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Provedor de voz inv\xE1lido." });
      return;
    }
    try {
      const voices = await fetchVoicesForProvider(
        provider
      );
      res.json({ voices });
    } catch (err) {
      res.status(400).json({ error: redactSecrets(err?.message || "Erro ao buscar vozes.") });
    }
  });
  app.get("/api/providers/:provider/models", async (req, res) => {
    const provider = String(req.params.provider);
    if (!ALLOWED_AI_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Provedor de IA inv\xE1lido." });
      return;
    }
    try {
      const models = await fetchModelsForProvider(
        provider
      );
      res.json({ models });
    } catch (err) {
      res.status(400).json({ error: redactSecrets(err?.message || "Erro ao buscar modelos.") });
    }
  });
  app.post("/api/voice/speak", async (req, res) => {
    const provider = String(req.body?.provider || "google");
    const voiceId = String(req.body?.voiceId || "Kore");
    const text = String(req.body?.text || "").trim();
    const language = typeof req.body?.language === "string" ? req.body.language : "pt-BR";
    if (!ALLOWED_VOICE_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Provedor de voz n\xE3o suportado." });
      return;
    }
    if (!text) {
      res.status(400).json({ error: "Informe o texto para sintetizar." });
      return;
    }
    try {
      const { buffer, contentType } = await synthesizeSpeechBuffer({
        provider,
        voiceId,
        text,
        language
      });
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "no-store");
      res.send(buffer);
    } catch (err) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/agent/chat", async (req, res) => {
    try {
      const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      if (!message) {
        res.status(400).json({ error: "Diga ou digite uma mensagem." });
        return;
      }
      const aiProvider = ALLOWED_AI_PROVIDERS.has(req.body?.aiProvider) ? req.body.aiProvider : "google";
      const aiModel = typeof req.body?.aiModel === "string" && req.body.aiModel.trim() ? req.body.aiModel.trim() : DEFAULT_GEMINI_MODEL;
      const historyItems = Array.isArray(
        req.body?.history
      ) ? req.body.history.slice(-8) : [];
      const language = req.body?.language === "en-US" ? "en-US" : "pt-BR";
      const systemInstruction = language === "en-US" ? "You are TROPA, a friendly, concise, intelligent personal voice assistant on Windows 11. Answer naturally in 1-3 short spoken sentences without markdown or bullet symbols." : 'Voc\xEA \xE9 TROPA, um assistente pessoal inteligente, amig\xE1vel e conciso inspirado no Jarvis para Windows 11. Responda sempre em portugu\xEAs do Brasil em 1 a 3 frases curtas naturais para leitura por voz, sem markdown, asteriscos ou listas. Se for sauda\xE7\xE3o inicial, comece com "Senhor, o que posso fazer por voc\xEA?".';
      if (aiProvider === "google") {
        const ai = getGeminiClient();
        const priorContext = historyItems.map((h) => `${h.role === "user" ? "Usu\xE1rio" : "TROPA"}: ${redactSecrets(String(h.text || "").slice(0, 300))}`).join("\n");
        const interaction = await ai.interactions.create({
          model: aiModel.startsWith("gemini") ? aiModel : DEFAULT_GEMINI_MODEL,
          input: priorContext ? `Contexto:
${priorContext}

Usu\xE1rio: ${message}` : message,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: "low" },
          store: false
        });
        res.json({
          reply: redactSecrets((interaction.output_text || "").trim() || "Senhor, o que posso fazer por voc\xEA?"),
          provider: "google",
          modelUsed: aiModel
        });
        return;
      }
      const messages = [
        ...historyItems.map((h) => ({
          role: h.role === "assistant" ? "assistant" : "user",
          content: redactSecrets(String(h.text || "").slice(0, 600))
        })),
        { role: "user", content: message }
      ];
      const reply = await callExternalChatCompletion({
        provider: aiProvider,
        model: aiModel,
        systemInstruction,
        messages
      });
      res.json({
        reply: redactSecrets(reply.trim()),
        provider: aiProvider,
        modelUsed: aiModel
      });
    } catch (err) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/agent/plan", async (req, res) => {
    try {
      const instruction = typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
      if (!instruction) {
        res.status(400).json({ error: "Envie uma instru\xE7\xE3o v\xE1lida para o agente." });
        return;
      }
      const aiProvider = ALLOWED_AI_PROVIDERS.has(req.body?.aiProvider) ? req.body.aiProvider : "google";
      const aiModel = typeof req.body?.aiModel === "string" && req.body.aiModel.trim() ? req.body.aiModel.trim() : DEFAULT_GEMINI_MODEL;
      const thinkingLevel = normalizeThinkingLevel(req.body?.thinkingLevel);
      const autonomyMode = req.body?.autonomyMode === "autonomous" ? "autonomous" : "supervised";
      const bridgeConnected = Boolean(req.body?.bridgeConnected);
      const systemContext = typeof req.body?.systemContext === "string" ? redactSecrets(req.body.systemContext.slice(0, 1200)) : "";
      const historyItems = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
      const historySummary = historyItems.map((h) => `${h?.role === "user" ? "Usu\xE1rio" : "TROPA"}: ${redactSecrets(String(h?.text || "").slice(0, 300))}`).join("\n");
      const systemInstruction = [
        "Voc\xEA \xE9 o TROPA AI, assistente pessoal aut\xF4nomo inspirado no Jarvis, projetado para Windows 11 x64 (otimizado para 8 GB de RAM).",
        "Responda sempre em portugu\xEAs do Brasil, de forma direta, t\xE9cnica, precisa e educada.",
        'Planeje tarefas em etapas execut\xE1veis reais usando PowerShell (Windows 11), controle mouse/teclado (JSON: {"action":"move|click|type|hotkey",...}), abrir programas, navegador/v\xEDdeos (Start-Process), Configura\xE7\xF5es do Windows (ms-settings:), arquivos, processos/servi\xE7os, vis\xE3o de tela, Blender MCP (c\xF3digo Python bpy) ou Gmail.',
        "SEGURAN\xC7A OBRIGAT\xD3RIA:",
        "- Nunca exponha, solicite ou invente senhas, tokens ou chaves de API.",
        '- Marque requiresApproval=true e riskLevel="high" sempre que uma etapa excluir arquivos/dados, alterar registro/pol\xEDticas/servi\xE7os cr\xEDticos, instalar/desinstalar software privilegiado, enviar e-mails ou realizar a\xE7\xE3o irrevers\xEDvel.',
        "- Em mouse_keyboard, sempre marque requiresApproval=true.",
        `- Modo atual: ${autonomyMode === "autonomous" ? "Aut\xF4nomo" : "Supervisionado"}.`,
        `- Ponte local Windows 11 (.EXE): ${bridgeConnected ? "CONECTADA em 127.0.0.1:8765" : "DESCONECTADA (gere comandos reais prontos para copiar ou executar quando conectar)"}.`
      ].join("\n");
      const promptText = [
        systemContext ? `Contexto do PC:
${systemContext}
` : "",
        historySummary ? `Hist\xF3rico recente:
${historySummary}
` : "",
        `Instru\xE7\xE3o do usu\xE1rio:
${instruction}`
      ].filter(Boolean).join("\n");
      if (aiProvider !== "google") {
        const externalJson = await callExternalChatCompletion({
          provider: aiProvider,
          model: aiModel,
          systemInstruction: systemInstruction + "\nResponda EXCLUSIVAMENTE com um JSON v\xE1lido com as chaves: assistantMessage (string), needsUserApproval (boolean), errorRecoveryNote (string), steps (array de objetos com id, title, category, description, tool, command, riskLevel, requiresApproval, reversible, expectedOutcome, fallbackHint).",
          messages: [{ role: "user", content: promptText }],
          jsonMode: aiProvider !== "openrouter"
        });
        const parsed2 = JSON.parse(stripJsonFences(externalJson));
        res.json({
          modelUsed: `${aiProvider}/${aiModel}`,
          thinkingLevel,
          reasoningSummary: "",
          ...parsed2
        });
        return;
      }
      const ai = getGeminiClient();
      const imageBlock = req.body?.screenCaptureBase64 ? parseDataUrlImage(req.body.screenCaptureBase64) : null;
      const inputPayload = imageBlock ? [
        { type: "image", mime_type: imageBlock.mime_type, data: imageBlock.data },
        { type: "text", text: promptText }
      ] : promptText;
      const modelToUse = aiModel.startsWith("gemini") ? aiModel : DEFAULT_GEMINI_MODEL;
      const interaction = await ai.interactions.create({
        model: modelToUse,
        input: inputPayload,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: thinkingLevel },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: PLAN_SCHEMA
        },
        store: false
      });
      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        res.status(502).json({ error: "O modelo n\xE3o retornou um plano estruturado." });
        return;
      }
      const parsed = JSON.parse(rawJson);
      const reasoningSummary = extractThoughtSummary(interaction);
      res.json({
        modelUsed: modelToUse,
        thinkingLevel,
        reasoningSummary,
        ...parsed
      });
    } catch (err) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/agent/analyze-screen", async (req, res) => {
    try {
      const imageBlock = parseDataUrlImage(req.body?.imageDataUrl);
      if (!imageBlock) {
        res.status(400).json({ error: "Imagem de tela inv\xE1lida ou muito grande (use PNG, JPEG ou WebP)." });
        return;
      }
      const question = typeof req.body?.question === "string" && req.body.question.trim() ? req.body.question.trim() : "Analise esta tela do Windows 11, identifique janelas abertas, poss\xEDveis erros e recomende os pr\xF3ximos passos objetivos.";
      const thinkingLevel = normalizeThinkingLevel(req.body?.thinkingLevel);
      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: [
          { type: "image", mime_type: imageBlock.mime_type, data: imageBlock.data },
          { type: "text", text: question }
        ],
        system_instruction: "Voc\xEA \xE9 o m\xF3dulo de vis\xE3o computacional do TROPA AI para Windows 11. Descreva exatamente o que v\xEA na captura de tela em portugu\xEAs do Brasil, destaque alertas/erros vis\xEDveis e sugira comandos PowerShell, atalhos ou a\xE7\xF5es de mouse/teclado concretas. N\xE3o exponha senhas ou chaves que possam aparecer na tela.",
        generation_config: { thinking_level: thinkingLevel },
        store: false
      });
      res.json({
        modelUsed: DEFAULT_GEMINI_MODEL,
        thinkingLevel,
        analysis: redactSecrets(interaction.output_text || "N\xE3o foi poss\xEDvel extrair descri\xE7\xE3o da imagem."),
        reasoningSummary: extractThoughtSummary(interaction)
      });
    } catch (err) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/agent/recover", async (req, res) => {
    try {
      const step = req.body?.step;
      const errorOutput = redactSecrets(String(req.body?.errorOutput || "").slice(0, 3e3));
      const originalGoal = String(req.body?.originalGoal || "").slice(0, 500);
      const thinkingLevel = normalizeThinkingLevel(req.body?.thinkingLevel);
      if (!step?.title || !errorOutput) {
        res.status(400).json({ error: "Informe a etapa e o erro para iniciar a autocorre\xE7\xE3o." });
        return;
      }
      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: [
          `Objetivo geral: ${originalGoal}`,
          `Etapa que falhou: ${step.title} (${step.category})`,
          `Comando original:
${step.command}`,
          `Erro retornado:
${errorOutput}`,
          "Diagnostique a causa raiz e gere um comando corretivo seguro para Windows 11."
        ].join("\n\n"),
        system_instruction: "Voc\xEA \xE9 o subsistema de autocorre\xE7\xE3o do TROPA AI. Responda apenas em portugu\xEAs do Brasil com diagn\xF3stico claro e comando corretivo real para Windows 11.",
        generation_config: { thinking_level: thinkingLevel },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: RECOVERY_SCHEMA
        },
        store: false
      });
      const parsed = JSON.parse(interaction.output_text || "{}");
      res.json({
        modelUsed: DEFAULT_GEMINI_MODEL,
        reasoningSummary: extractThoughtSummary(interaction),
        ...parsed
      });
    } catch (err) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/agent/gmail-draft", async (req, res) => {
    try {
      const instruction = String(req.body?.instruction || "").trim();
      const emailContext = redactSecrets(String(req.body?.emailContext || "").slice(0, 3e3));
      if (!instruction) {
        res.status(400).json({ error: "Descreva o e-mail que deseja redigir." });
        return;
      }
      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: emailContext ? `Contexto do e-mail original:
${emailContext}

Pedido do usu\xE1rio:
${instruction}` : `Pedido do usu\xE1rio:
${instruction}`,
        system_instruction: "Voc\xEA redige e-mails claros, profissionais e naturais em portugu\xEAs do Brasil para o usu\xE1rio revisar e aprovar antes de enviar pelo Gmail.",
        generation_config: { thinking_level: "medium" },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: DRAFT_SCHEMA
        },
        store: false
      });
      const parsed = JSON.parse(interaction.output_text || "{}");
      res.json(parsed);
    } catch (err) {
      const formatted = formatProviderError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.get("/api/gmail/messages", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Sess\xE3o do Gmail ausente ou expirada. Fa\xE7a login com Google para acessar o Gmail." });
      return;
    }
    try {
      const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const params = new URLSearchParams({ maxResults: "15" });
      if (query) params.set("q", query);
      const listRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (listRes.status === 401) {
        res.status(401).json({ error: "Token do Gmail expirado. Reconecte sua conta Google." });
        return;
      }
      if (!listRes.ok) {
        const text = await listRes.text();
        res.status(listRes.status).json({ error: redactSecrets(text || "Falha ao consultar Gmail.") });
        return;
      }
      const listData = await listRes.json();
      const refs = Array.isArray(listData?.messages) ? listData.messages : [];
      const messages = await Promise.all(
        refs.map(async (ref) => {
          const msgRes = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (!msgRes.ok) return null;
          const msg = await msgRes.json();
          const headers = msg?.payload?.headers;
          return {
            id: String(msg.id),
            threadId: String(msg.threadId || ""),
            from: getHeader(headers, "From"),
            to: getHeader(headers, "To"),
            subject: getHeader(headers, "Subject") || "(Sem assunto)",
            date: getHeader(headers, "Date"),
            snippet: String(msg.snippet || ""),
            unread: Array.isArray(msg.labelIds) && msg.labelIds.includes("UNREAD")
          };
        })
      );
      res.json({ messages: messages.filter(Boolean) });
    } catch {
      res.status(500).json({ error: "Erro de conex\xE3o ao acessar o Gmail." });
    }
  });
  app.get("/api/gmail/messages/:id", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Sess\xE3o do Gmail ausente ou expirada." });
      return;
    }
    const messageId = String(req.params.id || "").trim();
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(messageId)) {
      res.status(400).json({ error: "Identificador de mensagem inv\xE1lido." });
      return;
    }
    try {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (msgRes.status === 401) {
        res.status(401).json({ error: "Token do Gmail expirado. Reconecte sua conta Google." });
        return;
      }
      if (!msgRes.ok) {
        res.status(msgRes.status).json({ error: "N\xE3o foi poss\xEDvel carregar o e-mail selecionado." });
        return;
      }
      const msg = await msgRes.json();
      const headers = msg?.payload?.headers;
      res.json({
        id: String(msg.id),
        threadId: String(msg.threadId || ""),
        from: getHeader(headers, "From"),
        to: getHeader(headers, "To"),
        subject: getHeader(headers, "Subject") || "(Sem assunto)",
        date: getHeader(headers, "Date"),
        snippet: String(msg.snippet || ""),
        unread: Array.isArray(msg.labelIds) && msg.labelIds.includes("UNREAD"),
        bodyText: decodeGmailBody(msg.payload) || String(msg.snippet || "")
      });
    } catch {
      res.status(500).json({ error: "Erro ao carregar conte\xFAdo da mensagem." });
    }
  });
  app.post("/api/gmail/drafts", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Sess\xE3o do Gmail ausente ou expirada." });
      return;
    }
    const to = sanitizeHeader(String(req.body?.to || ""));
    const subject = sanitizeHeader(String(req.body?.subject || ""));
    const bodyText = String(req.body?.body || "");
    if (!subject && !bodyText) {
      res.status(400).json({ error: "Informe assunto ou texto para criar o rascunho." });
      return;
    }
    try {
      const raw = buildRawEmailBase64Url({ to, subject, body: bodyText });
      const draftRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ message: { raw } })
      });
      if (draftRes.status === 401) {
        res.status(401).json({ error: "Token do Gmail expirado. Reconecte sua conta Google." });
        return;
      }
      if (!draftRes.ok) {
        const text = await draftRes.text();
        res.status(draftRes.status).json({ error: redactSecrets(text || "Falha ao salvar rascunho.") });
        return;
      }
      const data = await draftRes.json();
      res.json({ ok: true, id: data?.id || "" });
    } catch {
      res.status(500).json({ error: "Erro ao criar rascunho no Gmail." });
    }
  });
  app.post("/api/gmail/send", async (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Sess\xE3o do Gmail ausente ou expirada." });
      return;
    }
    if (req.body?.confirmedByUser !== true) {
      res.status(400).json({ error: "O envio de e-mail exige confirma\xE7\xE3o expl\xEDcita do usu\xE1rio." });
      return;
    }
    const to = sanitizeHeader(String(req.body?.to || ""));
    const subject = sanitizeHeader(String(req.body?.subject || ""));
    const bodyText = String(req.body?.body || "");
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      res.status(400).json({ error: "Informe um endere\xE7o de destinat\xE1rio v\xE1lido." });
      return;
    }
    if (!subject) {
      res.status(400).json({ error: "Informe um assunto antes de enviar." });
      return;
    }
    try {
      const raw = buildRawEmailBase64Url({ to, subject, body: bodyText });
      const sendRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ raw })
      });
      if (sendRes.status === 401) {
        res.status(401).json({ error: "Token do Gmail expirado. Reconecte sua conta Google." });
        return;
      }
      if (!sendRes.ok) {
        const text = await sendRes.text();
        res.status(sendRes.status).json({ error: redactSecrets(text || "Falha ao enviar e-mail.") });
        return;
      }
      const data = await sendRes.json();
      res.json({ ok: true, id: data?.id || "" });
    } catch {
      res.status(500).json({ error: "Erro ao enviar e-mail pelo Gmail." });
    }
  });
  const isProd = process.env.NODE_ENV === "production";
  if (isProd && fs.existsSync(path.resolve(__dirname, "dist"))) {
    app.use(express.static(path.resolve(__dirname, "dist")));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(__dirname, "dist", "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  app.use((err, _req, res, _next) => {
    res.status(500).json({ error: redactSecrets(err.message || "Erro interno do servidor.") });
  });
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`TROPA AI server listening on http://localhost:${PORT}`);
  });
}
createApp();
